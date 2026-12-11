"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { useConnect } from "wagmi";
import { Seal } from "../components/Seal";
import { Sheet } from "../components/Sheet";
import { recentInvoices, type OnchainInvoice } from "../lib/chainData";
import { date, errorText, short, usd } from "../lib/format";
import { useQuill } from "../lib/quill";

const EXAMPLE_HASH = "0x5f1c0e9a77b2d4c3e8f6a19b02d7c4e5f8a3b6c9d0e1f2a3b4c5d6e7f8091a2b";

export default function Home() {
  const { address } = useQuill();
  return address ? <Ledger /> : <Landing />;
}

function Landing() {
  const { connect, connectors } = useConnect();
  return (
    <>
      <section className="hero">
        <div>
          <h1>Invoices you can check before you pay.</h1>
          <p className="lede">
            Quill seals each invoice so only the payer can read it, and records its fingerprint on QDay Aevum. The payer
            opens it, sees the fingerprints match, and pays in tUSD8. People and AI agents use the same contract.
          </p>
          <div className="actions">
            <button className="primary" onClick={() => connectors[0] && connect({ connector: connectors[0] })}>
              Connect wallet
            </button>
            <Link className="button" href="/activity">
              See activity on Aevum
            </Link>
          </div>
        </div>
        <div className="specimen">
          <Sheet
            title="Invoice"
            status="Example"
            from={{ address: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", name: "Northwind API" }}
            to={{ address: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC", name: "Atlas Research" }}
            dueDate={1797292800}
            lines={[
              { description: "Search API, 1,000 calls", quantity: "1000", unitAmount: "2000" },
              { description: "Priority support", quantity: "1", unitAmount: "500000" },
            ]}
            total={2_500_000n}
            footer={
              <div className="sheet-seal">
                <Seal hash={EXAMPLE_HASH} size={84} state="ok" draw label="Example fingerprint seal" />
                <p>
                  <strong>Verified.</strong> This invoice has the fingerprint recorded on Aevum, so it is the one the issuer
                  signed.
                </p>
              </div>
            }
          />
        </div>
      </section>
      <ol className="steps">
        <li>
          <h3>Write and seal</h3>
          <p>Line items and notes are encrypted to the payer. Only a fingerprint goes on chain.</p>
        </li>
        <li>
          <h3>Check against the chain</h3>
          <p>The payer decrypts it and Quill compares every field with what the issuer signed.</p>
        </li>
        <li>
          <h3>Pay in tUSD8</h3>
          <p>One signature and one transaction. Agents pay the same way, within limits their owner sets.</p>
        </li>
      </ol>
    </>
  );
}

function Ledger() {
  const { address, inbox, ready, unlock } = useQuill();
  const [tab, setTab] = useState<"received" | "sent">("received");
  const [enabling, setEnabling] = useState(false);
  const [problem, setProblem] = useState("");
  const { data, error, isLoading } = useQuery({ queryKey: ["invoices"], queryFn: recentInvoices, refetchInterval: 5000 });

  const me = address!.toLowerCase();
  const received = (data ?? []).filter((i) => i.payer.toLowerCase() === me);
  const sent = (data ?? []).filter((i) => i.issuer.toLowerCase() === me);
  const shown = tab === "received" ? received : sent;

  async function enable() {
    setEnabling(true);
    setProblem("");
    try {
      await unlock();
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setEnabling(false);
    }
  }

  return (
    <>
      {inbox === "off" && (
        <div className="notice">
          <p>
            <strong>Enable your inbox to receive invoices.</strong> People can only send you an invoice once you publish your
            encryption key. It takes two signatures in your wallet and costs no gas.
          </p>
          <button className="primary" disabled={!ready || enabling} onClick={enable}>
            {enabling ? "Check your wallet…" : "Enable inbox"}
          </button>
          {problem && <p className="error" role="alert">{problem}</p>}
        </div>
      )}
      <div className="page-head">
        <h1>Invoices</h1>
        <div className="tabs" role="group" aria-label="Show">
          <button aria-pressed={tab === "received"} onClick={() => setTab("received")}>
            Received {data ? received.length : ""}
          </button>
          <button aria-pressed={tab === "sent"} onClick={() => setTab("sent")}>
            Sent {data ? sent.length : ""}
          </button>
        </div>
      </div>

      {error ? (
        <p className="error">Could not read invoices from Aevum: {errorText(error)}</p>
      ) : isLoading ? (
        <p className="quiet">Reading invoices from Aevum…</p>
      ) : shown.length === 0 ? (
        <div className="empty">
          {tab === "received" ? (
            <p>No one has billed you yet. Share your address with whoever needs to send you an invoice.</p>
          ) : (
            <>
              <p>You have not sent an invoice yet.</p>
              <Link className="button primary" href="/new">Write an invoice</Link>
            </>
          )}
        </div>
      ) : (
        <ul className="ledger">
          {shown.map((i) => (
            <Row key={String(i.id)} invoice={i} incoming={tab === "received"} />
          ))}
        </ul>
      )}
    </>
  );
}

function Row({ invoice: i, incoming }: { invoice: OnchainInvoice; incoming: boolean }) {
  const other = incoming ? i.issuer : i.payer;
  const status = i.statusName.toLowerCase();
  return (
    <li>
      <Link className="ledger-row" href={`/invoice/${i.id}`} aria-label={`Invoice #${i.id}, ${incoming ? "from" : "to"} ${other}, ${usd(i.amount)}, ${i.statusName}`}>
        <Seal hash={i.contentHash} detail="mini" size={32} state={i.statusName === "Paid" ? "ok" : "idle"} />
        <span className="who">
          <strong>Invoice #{String(i.id)}</strong>
          <span>
            {incoming ? "From" : "To"} {short(other)}
            {incoming && i.agentId > 0n ? `, AI agent #${i.agentId}` : ""}
          </span>
        </span>
        <span className="due quiet">{i.dueDate ? `Due ${date(i.dueDate)}` : "No due date"}</span>
        <span className={`status ${status}`}>{i.statusName}</span>
        <span className="amount">{usd(i.amount)}</span>
      </Link>
    </li>
  );
}
