"use client";

import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { invoiceRegistryAbi, lineTotal, prepareInvoice, randomSalt, signInvoice, type Invoice } from "quill-core";
import { isAddress, parseEventLogs, type Address } from "viem";
import { client } from "../../lib/chainData";
import { chain, deployment } from "../../lib/config";
import { date, errorText, parseUsd, usd } from "../../lib/format";
import { store, useQuill } from "../../lib/quill";

const emptyLine = { description: "", quantity: "1", price: "" };
/** What step 1 costs depends on whether this wallet's key is already published and unlocked. */
function unlockDetail(inbox: "unknown" | "off" | "on", unlocked: boolean): string {
  if (unlocked) return "Already unlocked in this tab.";
  if (inbox === "on") return "One signature in your wallet. Free.";
  return "Two signatures the first time: one unlocks your key, one publishes it so you can read what you send. Free.";
}

function lineAmount(l: typeof emptyLine): bigint | null {
  try {
    if (!/^[1-9]\d*$/.test(l.quantity.trim())) return null;
    return BigInt(l.quantity.trim()) * parseUsd(l.price);
  } catch {
    return null;
  }
}

export default function NewInvoice() {
  const router = useRouter();
  const { address, ready, signer, inbox, key, unlock, send } = useQuill();
  const [payer, setPayer] = useState("");
  const [lines, setLines] = useState([emptyLine]);
  const [days, setDays] = useState("7");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [step, setStep] = useState(-1);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  const to = payer.trim();
  const validPayer = isAddress(to);
  const isSelf = validPayer && address?.toLowerCase() === to.toLowerCase();
  const payerKey = useQuery({
    queryKey: ["payer-inbox", to.toLowerCase()],
    queryFn: async () => Boolean(await store().getKey(to as Address)),
    enabled: validPayer && !isSelf,
  });

  const amounts = lines.map(lineAmount);
  const total = amounts.every((a) => a !== null) ? amounts.reduce<bigint>((s, a) => s + a!, 0n) : null;
  const dueDays = Number(days);
  const dueOk = /^\d+$/.test(days.trim()) && dueDays <= 3650;
  const dueAt = dueOk && dueDays > 0 ? Math.floor(Date.now() / 1000) + dueDays * 86_400 : 0;
  const busy = step >= 0;
  const steps = [
    ["Unlock your key", unlockDetail(inbox, Boolean(key))],
    ["Encrypt and upload", "Sealed to the payer and you."],
    ["Sign the invoice", "One more signature. Free."],
    ["Record it on Aevum", "One transaction, a little tQDAY for gas."],
  ] as const;

  const setLine = (index: number, patch: Partial<typeof emptyLine>) =>
    setLines((all) => all.map((l, i) => (i === index ? { ...l, ...patch } : l)));

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    try {
      if (!signer) throw new Error("Connect a wallet on QDay Aevum first.");
      if (!validPayer) throw new Error("Enter the payer's wallet address (0x followed by 40 characters).");
      if (isSelf) throw new Error("You cannot invoice yourself.");
      if (total === null || total === 0n) throw new Error("Give every line a description, a whole-number quantity and a price.");
      if (!dueOk) throw new Error("Due in days must be a whole number from 0 to 3650.");
      if (!(await store().getKey(to as Address))) {
        throw new Error("This payer has not enabled their Quill inbox, so the invoice cannot be sealed to them yet.");
      }
      const lineItems = lines.map((l) => ({
        description: l.description.trim(),
        quantity: l.quantity.trim(),
        unitAmount: String(parseUsd(l.price)),
      }));

      setSent(false);
      setStep(0);
      const key = await unlock();
      const invoice: Invoice = {
        version: 1,
        salt: randomSalt(),
        chainId: chain.id as Invoice["chainId"],
        registry: deployment.InvoiceRegistry,
        currency: { symbol: "tUSD8", address: deployment.tUSD8, decimals: 6 },
        ...(reference.trim() ? { invoiceNumber: reference.trim() } : {}),
        issuer: { address: signer.address },
        payer: { address: to as Address },
        amount: String(lineTotal(lineItems)),
        issuedAt: Math.floor(Date.now() / 1000),
        dueDate: dueAt,
        lineItems,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      };
      setStep(1);
      const input = await prepareInvoice(invoice, key, store());
      setStep(2);
      const signature = await signInvoice(signer, input, deployment.InvoiceRegistry, chain.id);
      setStep(3);
      const hash = await send(
        { address: deployment.InvoiceRegistry, abi: invoiceRegistryAbi, functionName: "createInvoice", args: [input, signature] },
        { eventName: "InvoiceCreated", args: { issuer: signer.address }, match: (e) => e.contentHash === input.contentHash },
        () => setSent(true),
      );
      const receipt = await client.getTransactionReceipt({ hash });
      const [created] = parseEventLogs({ abi: invoiceRegistryAbi, eventName: "InvoiceCreated", logs: receipt.logs });
      setStep(4);
      router.push(`/invoice/${created!.args.id}?sent=1`);
    } catch (e) {
      setError(errorText(e));
      setStep(-1);
    }
  }

  return (
    <>
      <div className="page-head">
        <h1>New invoice</h1>
      </div>
      <form className="compose" onSubmit={submit} noValidate>
        <div className="sheet">
          <label>
            Payer&apos;s wallet address
            <input value={payer} onChange={(e) => setPayer(e.target.value)} placeholder="0x…" autoComplete="off" spellCheck={false} aria-describedby="payer-hint" />
            <span id="payer-hint" className={`hint ${payerKey.data === true ? "ok" : payerKey.data === false || isSelf ? "bad" : ""}`} role="status">
              {!to
                ? "The person or agent who will pay."
                : !validPayer
                  ? "Keep typing: a wallet address is 0x followed by 40 characters."
                  : isSelf
                    ? "That is your own address."
                    : payerKey.isLoading
                      ? "Checking their inbox…"
                      : payerKey.data
                        ? "Ready to receive encrypted invoices."
                        : "This address hasn't enabled a Quill inbox yet. Ask them to open Quill and enable it."}
            </span>
          </label>

          <table className="line-table">
            <thead>
              <tr>
                <th>Description</th>
                <th className="qty">Qty</th>
                <th className="price">Unit price</th>
                <th className="amount">Amount</th>
                <th className="remove"><span className="visually-hidden">Remove</span></th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <td className="desc" data-label="Description">
                    <input aria-label={`Description, line ${i + 1}`} value={l.description} maxLength={500} onChange={(e) => setLine(i, { description: e.target.value })} placeholder="What you provided" />
                  </td>
                  <td className="qty" data-label="Qty">
                    <input aria-label={`Quantity, line ${i + 1}`} inputMode="numeric" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} />
                  </td>
                  <td className="price" data-label="Unit price">
                    <input aria-label={`Unit price in tUSD8, line ${i + 1}`} inputMode="decimal" value={l.price} placeholder="0.00" onChange={(e) => setLine(i, { price: e.target.value })} />
                  </td>
                  <td className="amount" data-label="Amount">{amounts[i] !== null ? usd(amounts[i]!, false) : "—"}</td>
                  <td className="remove">
                    {lines.length > 1 && (
                      <button type="button" aria-label={`Remove line ${i + 1}`} onClick={() => setLines(lines.filter((_, x) => x !== i))}>
                        ×
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div>
            <button type="button" className="link-button" disabled={lines.length >= 100} onClick={() => setLines([...lines, emptyLine])}>
              Add a line
            </button>
          </div>

          <div className="split">
            <label>
              Your reference <span className="quiet">(optional)</span>
              <input value={reference} maxLength={64} onChange={(e) => setReference(e.target.value)} placeholder="INV-0042" />
            </label>
            <label>
              Due in days
              <input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} aria-describedby="due-hint" />
              <span id="due-hint" className="hint">{dueOk ? (dueAt ? date(dueAt) : "No due date") : "0 to 3650"}</span>
            </label>
          </div>

          <label>
            Notes <span className="quiet">(optional)</span>
            <textarea value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} placeholder="Payment terms, thanks, anything else" />
          </label>

          <p className="total">
            <span>Total</span>
            <strong>{total !== null ? usd(total) : "—"}</strong>
          </p>
          <p className="public-note">
            <strong>Public on Aevum:</strong> both addresses, the total and the due date. <strong>Sealed:</strong> the line items,
            reference and notes. Only you and the payer can read them.
          </p>
        </div>

        <aside className="check">
          <h2>When you send</h2>
          <ol className="progress">
            {steps.map(([name, detail], i) => (
              <li key={name} data-state={step > i ? "done" : step === i ? "active" : "todo"}>
                <span>
                  {name}
                  <small>{detail}</small>
                </span>
              </li>
            ))}
          </ol>
          <button className="primary" type="submit" disabled={!ready || busy}>
            {busy ? (sent ? "Waiting for Aevum…" : "Check your wallet…") : "Send invoice"}
          </button>
          {!ready && <p className="quiet small">Connect a wallet on QDay Aevum to send.</p>}
          {error && <p className="error" role="alert">{error}</p>}
        </aside>
      </form>
    </>
  );
}
