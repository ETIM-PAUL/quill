"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { recentInvoices } from "../lib/chainData";
import { date, errorText, short, usd } from "../lib/format";
import { useQuill } from "../lib/quill";

export default function Invoices() {
  const { address, ready, key } = useQuill();
  const [tab, setTab] = useState<"received" | "sent">("received");
  const { data, error, isLoading } = useQuery({ queryKey: ["invoices"], queryFn: recentInvoices, refetchInterval: 5000 });

  if (!address) {
    return (
      <div className="card">
        <h1>Invoices you can check before you pay</h1>
        <p>
          Quill encrypts each invoice to its payer, anchors a fingerprint on QDay Aevum and settles it in tUSD8. People and AI
          agents use the same contract.
        </p>
        <p className="mute">Connect a wallet to see your invoices, or browse the <Link href="/activity">public activity</Link>.</p>
      </div>
    );
  }

  const mine = (data ?? []).filter(
    (i) => (tab === "received" ? i.payer : i.issuer).toLowerCase() === address.toLowerCase(),
  );

  return (
    <>
      <h1>Your invoices</h1>
      {ready && !key && (
        <div className="card">
          <b>Enable your inbox</b> so others can send you encrypted invoices. It takes two free signatures.
          Use the button at the top.
        </div>
      )}
      <div className="tabs">
        <button aria-pressed={tab === "received"} onClick={() => setTab("received")}>Received</button>
        <button aria-pressed={tab === "sent"} onClick={() => setTab("sent")}>Sent</button>
      </div>
      <div className="card scroll">
        {error ? (
          <p className="error">{errorText(error)}</p>
        ) : isLoading ? (
          <p className="mute">Reading the chain…</p>
        ) : mine.length === 0 ? (
          <p className="mute">Nothing {tab} yet.</p>
        ) : (
          <table>
            <thead>
              <tr><th>Invoice</th><th>{tab === "received" ? "From" : "To"}</th><th>Due</th><th>Status</th><th className="num">Amount</th></tr>
            </thead>
            <tbody>
              {mine.map((i) => (
                <tr key={String(i.id)}>
                  <td><Link href={`/invoice/${i.id}`}>#{String(i.id)}</Link></td>
                  <td className="mono">
                    {short(tab === "received" ? i.issuer : i.payer)}
                    {tab === "received" && i.agentId > 0n && <span className="pill">agent #{String(i.agentId)}</span>}
                  </td>
                  <td>{date(i.dueDate)}</td>
                  <td><span className={`pill ${i.statusName === "Paid" ? "ok" : ""}`}>{i.statusName}</span></td>
                  <td className="num">{usd(i.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
