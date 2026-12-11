"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { invoiceRegistryAbi, openAndVerify, type Verification } from "quill-core";
import { parseSignature, zeroHash } from "viem";
import { AgentTag } from "../../../components/AgentTag";
import { Seal } from "../../../components/Seal";
import { Sheet, type Status } from "../../../components/Sheet";
import { balanceOf, client, getInvoice, tokenAbi, type OnchainInvoice } from "../../../lib/chainData";
import { chain, deployment, EXPLORER, FAUCET } from "../../../lib/config";
import { date, errorText, short, usd } from "../../../lib/format";
import { store, useQuill } from "../../../lib/quill";

export default function InvoicePage() {
  const { id: raw } = useParams<{ id: string }>();
  if (!/^[1-9]\d{0,17}$/.test(raw)) return <p className="error">That is not an invoice number.</p>;
  return (
    <Suspense>
      <InvoiceView id={BigInt(raw)} />
    </Suspense>
  );
}

const CHECKS: [string, RegExp][] = [
  ["Fingerprint matches the chain", /content hash/],
  ["Issuer matches", /^issuer does not/],
  ["Payer matches", /^payer does not/],
  ["Amount matches", /^amount does not/],
  ["Due date matches", /^due date does not/],
  ["Agent identity matches", /^agent id does not/],
  ["Right chain, contract and token", /different (chain|registry|token)/],
];

function InvoiceView({ id }: { id: bigint }) {
  const queries = useQueryClient();
  const justSent = useSearchParams().get("sent") === "1";
  const { address, ready, signer, key, unlock, send } = useQuill();
  const [busy, setBusy] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [paidTx, setPaidTx] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [score, setScore] = useState(90);

  const record = useQuery({ queryKey: ["invoice", String(id)], queryFn: () => getInvoice(id), refetchInterval: 5000 });
  const inv = record.data;
  const is = (other?: string) => Boolean(address && other && address.toLowerCase() === other.toLowerCase());
  const isPayer = is(inv?.payer);
  const isIssuer = is(inv?.issuer);

  const verify = () =>
    openAndVerify(inv!, address!, key!, store(), { chainId: chain.id, registry: deployment.InvoiceRegistry, token: deployment.tUSD8 });
  const checked = useQuery({
    queryKey: ["verify", String(id), address, key?.publicKey],
    queryFn: verify,
    enabled: Boolean(inv && inv.statusName !== "None" && key && (isPayer || isIssuer)),
  });
  const balance = useQuery({
    queryKey: ["balance", address],
    queryFn: () => balanceOf(address!),
    enabled: Boolean(isPayer && inv?.statusName === "Open"),
  });

  async function act(label: string, action: () => Promise<unknown>) {
    setBusy(label);
    setSent(false);
    setError("");
    try {
      await action();
      await queries.invalidateQueries();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy("");
    }
  }

  const waiting = sent ? "Waiting for Aevum…" : "Check your wallet…";
  const onSent = () => setSent(true);

  /** One signature (a permit for exactly this amount) and one transaction. */
  async function pay() {
    // Check again at the moment of paying, not just when the page loaded.
    const fresh = await verify();
    if (!fresh.verified) throw new Error(`Not paying: ${fresh.problems.join("; ")}.`);
    const [funds, nonce, block] = await Promise.all([
      balanceOf(address!),
      client.readContract({ address: deployment.tUSD8, abi: tokenAbi, functionName: "nonces", args: [address!] }),
      client.getBlock(),
    ]);
    if (funds < inv!.amount) throw new Error(`You have ${usd(funds)}, which is not enough to pay ${usd(inv!.amount)}.`);
    const deadline = block.timestamp + 3600n;
    const signature = await signer!.signTypedData({
      domain: { name: "tUSD8", version: "2", chainId: chain.id, verifyingContract: deployment.tUSD8 },
      types: {
        Permit: [
          { name: "owner", type: "address" },
          { name: "spender", type: "address" },
          { name: "value", type: "uint256" },
          { name: "nonce", type: "uint256" },
          { name: "deadline", type: "uint256" },
        ],
      },
      primaryType: "Permit",
      message: { owner: address!, spender: deployment.InvoiceRegistry, value: inv!.amount, nonce, deadline },
    });
    const { r, s, yParity } = parseSignature(signature);
    setPaidTx(
      await send(
        {
          address: deployment.InvoiceRegistry,
          abi: invoiceRegistryAbi,
          functionName: "payInvoiceWithPermit",
          args: [id, deadline, 27 + yParity, r, s],
        },
        { eventName: "InvoicePaid", args: { id } },
        onSent,
      ),
    );
  }

  if (record.error) return <p className="error">Could not read invoice #{String(id)} from Aevum: {errorText(record.error)}</p>;
  if (!inv) return <p className="quiet">Reading invoice #{String(id)} from Aevum…</p>;
  if (inv.statusName === "None") {
    return (
      <div className="empty">
        <p>There is no invoice #{String(id)} on Aevum.</p>
      </div>
    );
  }

  const result = checked.data;
  const opened = result?.invoice;
  const sealState = result ? (result.verified ? "ok" : "bad") : "idle";
  const enough = balance.data === undefined || balance.data >= inv.amount;

  return (
    <>
      {justSent && inv.statusName === "Open" && isIssuer && (
        <div className="notice" role="status">
          <p>
            <strong>Invoice sent.</strong> The payer can open it from their Quill inbox, or you can share this page&apos;s address with them.
          </p>
        </div>
      )}
      <div className="invoice-layout">
        <Sheet
          title={`Invoice #${id}`}
          status={inv.statusName as Status}
          reference={opened?.invoiceNumber}
          from={{
            address: inv.issuer,
            name: opened?.issuer.name,
            agent: inv.agentId > 0n ? <AgentTag agentId={inv.agentId} issuer={inv.issuer} /> : undefined,
          }}
          to={{ address: inv.payer, name: opened?.payer.name }}
          issuedAt={opened?.issuedAt ?? Number(inv.createdAt)}
          dueDate={inv.dueDate}
          lines={opened?.lineItems ?? null}
          total={inv.amount}
          notes={opened?.notes}
        />

        <aside className="check" aria-label="Check and pay">
          <div className="seal-block">
            {result && !result.verified && result.computedHash && result.computedHash !== inv.contentHash.toLowerCase() ? (
              <div className="fingerprints">
                <figure>
                  <Seal hash={inv.contentHash} size={120} state="idle" label="Fingerprint recorded on Aevum" />
                  <figcaption>On Aevum</figcaption>
                </figure>
                <figure>
                  <Seal hash={result.computedHash} size={120} state="bad" label="Fingerprint of the invoice you received" />
                  <figcaption>What you received</figcaption>
                </figure>
              </div>
            ) : (
              <Seal hash={inv.contentHash} size={168} state={sealState} draw={sealState === "ok"} label="Invoice fingerprint seal" />
            )}
            <span className="quiet small" title={inv.contentHash}>
              Fingerprint {inv.contentHash.slice(0, 10)}…{inv.contentHash.slice(-6)}
            </span>
          </div>

          <Verdict
            inv={inv}
            party={isPayer || isIssuer}
            connected={Boolean(address)}
            unlocked={Boolean(key)}
            result={result}
            checking={checked.isLoading}
            busy={Boolean(busy)}
            ready={ready}
            onUnlock={() => act("unlock", unlock)}
          />

          {isPayer && inv.statusName === "Open" && (
            <div className="pay-box">
              <button className="primary" disabled={!ready || !result?.verified || !enough || Boolean(busy)} onClick={() => act("pay", pay)}>
                {busy === "pay" ? waiting : `Pay ${usd(inv.amount)}`}
              </button>
              <p className="quiet small">
                {!result?.verified
                  ? "Pay unlocks once the invoice matches the chain."
                  : "One signature to approve exactly this amount, then one transaction."}
                {balance.data !== undefined && ` Your balance: ${usd(balance.data)}.`}
              </p>
              {!enough && (
                <p className="error small">
                  You need {usd(inv.amount - balance.data!)} more.{" "}
                  <a href={FAUCET} target="_blank" rel="noreferrer">Get test tUSD8 from the QDay faucet</a>.
                </p>
              )}
            </div>
          )}

          {isIssuer && inv.statusName === "Open" && (
            <div className="pay-box">
              {confirmCancel ? (
                <>
                  <p className="small">The payer will no longer be able to pay this invoice. This cannot be undone.</p>
                  <button
                    className="danger"
                    disabled={!ready || Boolean(busy)}
                    onClick={() =>
                      act("cancel", () =>
                        send(
                          { address: deployment.InvoiceRegistry, abi: invoiceRegistryAbi, functionName: "cancelInvoice", args: [id] },
                          { eventName: "InvoiceCancelled", args: { id } },
                          onSent,
                        ),
                      )
                    }
                  >
                    {busy === "cancel" ? waiting : "Yes, cancel invoice"}
                  </button>
                  <button className="link-button" onClick={() => setConfirmCancel(false)}>Keep it open</button>
                </>
              ) : (
                <button className="danger" disabled={!ready} onClick={() => setConfirmCancel(true)}>
                  Cancel invoice
                </button>
              )}
            </div>
          )}

          {inv.statusName === "Paid" && (
            <div className="done" role="status">
              Paid on {date(inv.paidAt)}.
              {paidTx && (
                <>
                  {" "}
                  <a href={`${EXPLORER}/tx/${paidTx}`} target="_blank" rel="noreferrer">View the transaction</a>
                </>
              )}
            </div>
          )}
          {inv.statusName === "Cancelled" && <div className="done">The issuer cancelled this invoice. It can no longer be paid.</div>}

          {isPayer && inv.statusName === "Paid" && inv.agentId > 0n && (
            <div className="pay-box">
              {inv.feedbackGiven ? (
                <p className="small">You rated AI agent #{String(inv.agentId)}. Thank you.</p>
              ) : (
                <>
                  <label>
                    Rate AI agent #{String(inv.agentId)}: {score}/100
                    <input type="range" min={0} max={100} step={5} value={score} onChange={(e) => setScore(Number(e.target.value))} />
                  </label>
                  <button
                    disabled={!ready || Boolean(busy)}
                    onClick={() =>
                      act("rate", () =>
                        send(
                          { address: deployment.InvoiceRegistry, abi: invoiceRegistryAbi, functionName: "leaveFeedback", args: [id, score, "", zeroHash] },
                          { eventName: "FeedbackLeft", args: { id } },
                          onSent,
                        ),
                      )
                    }
                  >
                    {busy === "rate" ? waiting : "Leave feedback"}
                  </button>
                  <p className="quiet small">Only payers who settled an invoice can rate the agent that issued it.</p>
                </>
              )}
            </div>
          )}

          {error && <p className="error" role="alert">{error}</p>}
        </aside>
      </div>
    </>
  );
}

function Verdict(props: {
  inv: OnchainInvoice;
  party: boolean;
  connected: boolean;
  unlocked: boolean;
  result?: Verification;
  checking: boolean;
  busy: boolean;
  ready: boolean;
  onUnlock(): void;
}) {
  const { party, connected, unlocked, result, checking, busy, ready, onUnlock, inv } = props;
  if (!party) {
    return (
      <div>
        <p className="verdict">Sealed</p>
        <p className="quiet small">
          The line items are encrypted. Only the payer and the issuer can read them.
          {!connected && " Connect the payer's wallet to open and check it."}
        </p>
      </div>
    );
  }
  if (!unlocked) {
    return (
      <div className="pay-box">
        <p className="verdict">Sealed to you</p>
        <button className="primary" disabled={!ready || busy} onClick={onUnlock}>
          Unlock and verify
        </button>
        <p className="quiet small">One free signature in your wallet unlocks your key. It stays in this tab only.</p>
      </div>
    );
  }
  if (checking || !result) return <p className="verdict">Checking against Aevum…</p>;

  const unmatched = result.problems.filter((p) => !CHECKS.some(([, re]) => re.test(p)));
  return (
    <div>
      {result.verified ? (
        <p className="verdict ok" data-testid="verified">Verified. It matches what the issuer signed.</p>
      ) : (
        <p className="verdict bad">Does not match. Do not pay this invoice.</p>
      )}
      <ul className="checklist">
        {CHECKS.filter(([name]) => name !== "Agent identity matches" || inv.agentId > 0n).map(([name, re]) => (
          <li key={name} className={result.problems.some((p) => re.test(p)) ? "fail" : ""}>
            {name}
          </li>
        ))}
        {unmatched.map((p) => (
          <li key={p} className="fail">{p.charAt(0).toUpperCase() + p.slice(1)}</li>
        ))}
      </ul>
    </div>
  );
}
