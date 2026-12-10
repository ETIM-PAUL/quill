"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { invoiceRegistryAbi, lineTotal, prepareInvoice, randomSalt, signInvoice, type Invoice } from "quill-core";
import { isAddress, parseEventLogs, type Address } from "viem";
import { client } from "../../lib/chainData";
import { chain, deployment } from "../../lib/config";
import { errorText, parseUsd, usd } from "../../lib/format";
import { store, useQuill } from "../../lib/quill";

const emptyLine = { description: "", quantity: "1", price: "" };

export default function NewInvoice() {
  const router = useRouter();
  const { ready, signer, unlock, send } = useQuill();
  const [payer, setPayer] = useState("");
  const [lines, setLines] = useState([emptyLine]);
  const [days, setDays] = useState("7");
  const [number, setNumber] = useState("");
  const [notes, setNotes] = useState("");
  const [step, setStep] = useState("");
  const [error, setError] = useState("");

  const setLine = (index: number, patch: Partial<typeof emptyLine>) =>
    setLines((all) => all.map((l, i) => (i === index ? { ...l, ...patch } : l)));

  function items() {
    return lines.map((l) => {
      if (!/^[1-9]\d*$/.test(l.quantity.trim())) throw new Error("quantity must be a whole number");
      return { description: l.description.trim(), quantity: l.quantity.trim(), unitAmount: String(parseUsd(l.price)) };
    });
  }

  let total = "—";
  try {
    total = usd(lineTotal(items()));
  } catch {
    // Incomplete form: no total yet.
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    try {
      if (!signer) throw new Error("connect a wallet on Aevum first");
      if (!isAddress(payer.trim())) throw new Error("the payer is not a valid address");
      const to = payer.trim() as Address;
      if (to.toLowerCase() === signer.address.toLowerCase()) throw new Error("you cannot invoice yourself");
      const lineItems = items();
      const amount = lineTotal(lineItems);
      if (amount === 0n) throw new Error("the total must be above zero");
      const dueDays = Number(days);
      if (!Number.isInteger(dueDays) || dueDays < 0 || dueDays > 3650) throw new Error("due days must be 0 to 3650");
      if (!(await store().getKey(to))) throw new Error("the payer has not enabled their Quill inbox yet. Ask them to, then try again.");

      setStep("Sign to unlock your key…");
      const key = await unlock();
      const now = Math.floor(Date.now() / 1000);
      const invoice: Invoice = {
        version: 1,
        salt: randomSalt(),
        chainId: chain.id as Invoice["chainId"],
        registry: deployment.InvoiceRegistry,
        currency: { symbol: "tUSD8", address: deployment.tUSD8, decimals: 6 },
        ...(number.trim() ? { invoiceNumber: number.trim() } : {}),
        issuer: { address: signer.address },
        payer: { address: to },
        amount: String(amount),
        issuedAt: now,
        dueDate: dueDays ? now + dueDays * 86_400 : 0,
        lineItems,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      };
      setStep("Encrypting and uploading…");
      const input = await prepareInvoice(invoice, key, store());
      setStep("Sign the invoice…");
      const signature = await signInvoice(signer, input, deployment.InvoiceRegistry, chain.id);
      setStep("Confirm the transaction…");
      const hash = await send({ address: deployment.InvoiceRegistry, abi: invoiceRegistryAbi, functionName: "createInvoice", args: [input, signature] });
      const receipt = await client.getTransactionReceipt({ hash });
      const [created] = parseEventLogs({ abi: invoiceRegistryAbi, eventName: "InvoiceCreated", logs: receipt.logs });
      router.push(`/invoice/${created!.args.id}`);
    } catch (e) {
      setError(errorText(e));
      setStep("");
    }
  }

  return (
    <>
      <h1>New invoice</h1>
      <form className="card" onSubmit={submit}>
        <label>Payer address<input value={payer} onChange={(e) => setPayer(e.target.value)} placeholder="0x…" required /></label>
        {lines.map((l, i) => (
          <div className="row" key={i}>
            <label>Description<input value={l.description} maxLength={500} onChange={(e) => setLine(i, { description: e.target.value })} required /></label>
            <label className="narrow">Quantity<input inputMode="numeric" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} required /></label>
            <label className="narrow">Unit price<input inputMode="decimal" value={l.price} placeholder="0.50" onChange={(e) => setLine(i, { price: e.target.value })} required /></label>
            {lines.length > 1 && (
              <label style={{ flex: 0 }}><button type="button" aria-label="Remove line" onClick={() => setLines(lines.filter((_, x) => x !== i))}>×</button></label>
            )}
          </div>
        ))}
        <p><button type="button" disabled={lines.length >= 100} onClick={() => setLines([...lines, emptyLine])}>Add line</button></p>
        <div className="row">
          <label>Your reference (optional)<input value={number} maxLength={64} onChange={(e) => setNumber(e.target.value)} /></label>
          <label className="narrow">Due in days<input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></label>
        </div>
        <label>Private notes (optional)<textarea value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} /></label>
        <p className="big">{total}</p>
        <p className="mute">Line items and notes are encrypted to the payer and you. The amount, both addresses and the due date are public on-chain.</p>
        <button className="primary" type="submit" disabled={!ready || Boolean(step)}>{step || "Encrypt, sign and send"}</button>
        {!ready && <p className="mute">Connect a wallet on Aevum to send.</p>}
        {error && <p className="error" role="alert">{error}</p>}
      </form>
    </>
  );
}
