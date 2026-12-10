"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "next/navigation";
import { useState } from "react";
import { invoiceRegistryAbi, openAndVerify } from "quill-core";
import { parseSignature, zeroHash } from "viem";
import { agentOwner, client, getInvoice, tokenAbi } from "../../../lib/chainData";
import { chain, deployment } from "../../../lib/config";
import { date, errorText, usd } from "../../../lib/format";
import { store, useQuill } from "../../../lib/quill";

export default function InvoicePage() {
  const { id: raw } = useParams<{ id: string }>();
  if (!/^[1-9]\d{0,17}$/.test(raw)) return <p className="error">That is not an invoice number.</p>;
  return <InvoiceView id={BigInt(raw)} />;
}

function InvoiceView({ id }: { id: bigint }) {
  const queries = useQueryClient();
  const { address, ready, signer, key, unlock, send } = useQuill();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [txHash, setTxHash] = useState("");
  const [score, setScore] = useState("90");

  const record = useQuery({ queryKey: ["invoice", String(id)], queryFn: () => getInvoice(id), refetchInterval: 5000 });
  const inv = record.data;
  const is = (other?: string) => Boolean(address && other && address.toLowerCase() === other.toLowerCase());
  const isPayer = is(inv?.payer);
  const isIssuer = is(inv?.issuer);

  const verify = () =>
    openAndVerify(inv!, address!, key!, store(), {
      chainId: chain.id,
      registry: deployment.InvoiceRegistry,
      token: deployment.tUSD8,
    });
  const checked = useQuery({
    queryKey: ["verify", String(id), address, key?.publicKey],
    queryFn: verify,
    enabled: Boolean(inv && inv.statusName !== "None" && key && (isPayer || isIssuer)),
  });
  const identity = useQuery({
    queryKey: ["agent", String(inv?.agentId)],
    queryFn: () => agentOwner(inv!.agentId),
    enabled: Boolean(inv && inv.agentId > 0n),
  });

  async function act(label: string, action: () => Promise<string | void>) {
    setBusy(label);
    setError("");
    try {
      const hash = await action();
      if (hash) setTxHash(hash);
      await queries.invalidateQueries();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy("");
    }
  }

  /** One signature (permit for exactly this amount) and one transaction. */
  async function pay() {
    // Check again at the moment of paying, not just when the page loaded.
    const fresh = await verify();
    if (!fresh.verified) throw new Error(`not paying: ${fresh.problems.join("; ")}`);
    const [balance, nonce, block] = await Promise.all([
      client.readContract({ address: deployment.tUSD8, abi: tokenAbi, functionName: "balanceOf", args: [address!] }),
      client.readContract({ address: deployment.tUSD8, abi: tokenAbi, functionName: "nonces", args: [address!] }),
      client.getBlock(),
    ]);
    if (balance < inv!.amount) throw new Error(`you have ${usd(balance)}, not enough to pay`);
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
    return send({
      address: deployment.InvoiceRegistry,
      abi: invoiceRegistryAbi,
      functionName: "payInvoiceWithPermit",
      args: [id, deadline, 27 + yParity, r, s],
    });
  }

  if (record.error) return <p className="error">{errorText(record.error)}</p>;
  if (!inv) return <p className="mute">Reading the chain…</p>;
  if (inv.statusName === "None") return <p>There is no invoice #{String(id)}.</p>;

  const result = checked.data;
  return (
    <>
      <h1>Invoice #{String(id)}</h1>
      <div className="card">
        <span className={`pill ${inv.statusName === "Paid" ? "ok" : ""}`}>{inv.statusName}</span>{" "}
        {result?.verified && <span className="pill ok" data-testid="verified">✓ Verified</span>}
        {result && !result.verified && <span className="pill bad">Not verified</span>}
        <p className="big">{usd(inv.amount)}</p>
        <p>
          From <span className="mono">{inv.issuer}</span><br />
          To <span className="mono">{inv.payer}</span><br />
          Due {date(inv.dueDate)}
        </p>
        <p className="mute">
          {inv.agentId === 0n
            ? "The issuer has no ERC-8004 agent identity (a person, or an unregistered agent)."
            : identity.data === undefined
              ? "Checking the agent identity…"
              : identity.data?.toLowerCase() === inv.issuer.toLowerCase()
                ? `ERC-8004 agent #${inv.agentId}, owned by this issuer.`
                : `Warning: the issuer no longer owns ERC-8004 agent #${inv.agentId}.`}
        </p>
      </div>

      <div className="card">
        {!isPayer && !isIssuer ? (
          <p className="mute">The line items are encrypted. Only the payer and the issuer can read them.</p>
        ) : !key ? (
          <>
            <p>The line items are encrypted to you.</p>
            <button className="primary" disabled={!ready || Boolean(busy)} onClick={() => act("unlock", async () => void (await unlock()))}>
              Unlock and verify
            </button>
          </>
        ) : !result ? (
          <p className="mute">Decrypting and checking against the chain…</p>
        ) : (
          <>
            {result.problems.length > 0 && (
              <div className="error">
                <b>Do not pay this invoice.</b>
                <ul>{result.problems.map((p) => <li key={p}>{p}</li>)}</ul>
              </div>
            )}
            {result.invoice && (
              <>
                {result.invoice.invoiceNumber && <p>Reference: {result.invoice.invoiceNumber}</p>}
                <table>
                  <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Unit price</th></tr></thead>
                  <tbody>
                    {result.invoice.lineItems.map((l, i) => (
                      <tr key={i}><td>{l.description}</td><td className="num">{l.quantity}</td><td className="num">{usd(BigInt(l.unitAmount))}</td></tr>
                    ))}
                  </tbody>
                </table>
                {result.invoice.notes && <p>{result.invoice.notes}</p>}
              </>
            )}
          </>
        )}
      </div>

      <div className="row">
        {isPayer && inv.statusName === "Open" && (
          <button className="primary" disabled={!ready || !result?.verified || Boolean(busy)} onClick={() => act("pay", pay)}>
            {busy === "pay" ? "Paying…" : `Pay ${usd(inv.amount)}`}
          </button>
        )}
        {isIssuer && inv.statusName === "Open" && (
          <button
            disabled={!ready || Boolean(busy)}
            onClick={() => act("cancel", () => send({ address: deployment.InvoiceRegistry, abi: invoiceRegistryAbi, functionName: "cancelInvoice", args: [id] }))}
          >
            Cancel invoice
          </button>
        )}
      </div>

      {isPayer && inv.statusName === "Paid" && inv.agentId > 0n && (
        <div className="card">
          {inv.feedbackGiven ? (
            <p>You rated this agent. ✓</p>
          ) : (
            <div className="row">
              <label className="narrow">Rate the agent (0–100)<input inputMode="numeric" value={score} onChange={(e) => setScore(e.target.value)} /></label>
              <button
                disabled={!ready || Boolean(busy) || !/^(100|[1-9]?\d)$/.test(score)}
                onClick={() => act("rate", () => send({ address: deployment.InvoiceRegistry, abi: invoiceRegistryAbi, functionName: "leaveFeedback", args: [id, Number(score), "", zeroHash] }))}
              >
                Leave feedback
              </button>
            </div>
          )}
        </div>
      )}

      {error && <p className="error" role="alert">{error}</p>}
      {txHash && <p>Done: <a className="mono" href={`${chain.blockExplorers.default.url}/tx/${txHash}`} target="_blank" rel="noreferrer">{txHash}</a></p>}
      <p className="mute mono">content hash {inv.contentHash}</p>
    </>
  );
}
