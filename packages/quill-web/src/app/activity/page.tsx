"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Seal } from "../../components/Seal";
import { activityBefore, recentInvoices } from "../../lib/chainData";
import { EXPLORER } from "../../lib/config";
import { ago, errorText, short, usd } from "../../lib/format";

export default function Activity() {
  const feed = useInfiniteQuery({
    queryKey: ["activity"],
    queryFn: ({ pageParam }) => activityBefore(pageParam),
    initialPageParam: null as bigint | null,
    getNextPageParam: (page) => page.next ?? undefined,
    refetchInterval: 10_000,
  });
  const invoices = useQuery({ queryKey: ["invoices"], queryFn: recentInvoices });
  const byId = new Map((invoices.data ?? []).map((i) => [i.id, i]));
  const events = feed.data?.pages.flatMap((p) => p.events) ?? [];

  const agentNote = (id: bigint) => {
    const agentId = byId.get(id)?.agentId ?? 0n;
    return agentId > 0n ? ` (AI agent #${agentId})` : "";
  };

  function sentence(e: (typeof events)[number]) {
    const invoice = <Link href={`/invoice/${e.args.id}`}>invoice #{String(e.args.id)}</Link>;
    switch (e.eventName) {
      case "InvoiceCreated":
        return (
          <>
            {short(e.args.issuer)}{agentNote(e.args.id)} billed {short(e.args.payer)} {usd(e.args.amount)} with {invoice}
          </>
        );
      case "InvoicePaid":
        return (
          <>
            {short(e.args.payer)} <span className="verb-paid">paid</span> {short(e.args.issuer)}{agentNote(e.args.id)} {usd(e.args.amount)} for {invoice}
          </>
        );
      case "InvoiceCancelled":
        return (
          <>
            {short(e.args.issuer)} <span className="verb-cancelled">cancelled</span> {invoice}
          </>
        );
      case "FeedbackLeft":
        return (
          <>
            {short(e.args.payer)} rated AI agent #{String(e.args.agentId)} {e.args.score}/100 after paying {invoice}
          </>
        );
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Activity</h1>
          <p className="quiet">Every Quill event on Aevum, newest first, from people and AI agents alike.</p>
        </div>
      </div>
      {feed.error ? (
        <p className="error">Could not read events from Aevum: {errorText(feed.error)}</p>
      ) : feed.isLoading ? (
        <p className="quiet">Reading events from Aevum…</p>
      ) : events.length === 0 ? (
        <div className="empty">
          <p>{feed.hasNextPage ? "Nothing in recent blocks." : "No invoices on Aevum yet."}</p>
          <Link className="button primary" href="/new">Write the first invoice</Link>
        </div>
      ) : (
        <ul className="journal">
          {events.map((e) => {
            const hash = byId.get(e.args.id!)?.contentHash;
            return (
              <li key={`${e.transactionHash}-${e.logIndex}`}>
                <time dateTime={new Date(e.time * 1000).toISOString()}>{e.time ? ago(e.time) : ""}</time>
                {hash ? <Seal hash={hash} detail="mini" size={28} state={e.eventName === "InvoicePaid" ? "ok" : "idle"} /> : <span />}
                <span className="what">{sentence(e)}</span>
                <a className="tx" href={`${EXPLORER}/tx/${e.transactionHash}`} target="_blank" rel="noreferrer" aria-label={`View transaction ${e.transactionHash}`}>
                  View
                </a>
              </li>
            );
          })}
        </ul>
      )}
      {feed.hasNextPage && events.length > 0 && (
        <button className="more" onClick={() => feed.fetchNextPage()} disabled={feed.isFetchingNextPage}>
          {feed.isFetchingNextPage ? "Loading…" : "Load older events"}
        </button>
      )}
    </>
  );
}
