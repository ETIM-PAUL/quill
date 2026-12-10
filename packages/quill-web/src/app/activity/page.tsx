"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { activityBefore, recentInvoices } from "../../lib/chainData";
import { EXPLORER } from "../../lib/config";
import { errorText, short, usd } from "../../lib/format";

export default function Activity() {
  const feed = useInfiniteQuery({
    queryKey: ["activity"],
    queryFn: ({ pageParam }) => activityBefore(pageParam),
    initialPageParam: null as bigint | null,
    getNextPageParam: (page) => page.next ?? undefined,
    refetchInterval: 10_000,
  });
  // Used to mark which invoices came from agents.
  const invoices = useQuery({ queryKey: ["invoices"], queryFn: recentInvoices });
  const agentOf = new Map((invoices.data ?? []).map((i) => [i.id, i.agentId]));
  const events = feed.data?.pages.flatMap((p) => p.events) ?? [];

  const describe = (e: (typeof events)[number]) => {
    switch (e.eventName) {
      case "InvoiceCreated":
        return `${short(e.args.issuer)} billed ${short(e.args.payer)} ${usd(e.args.amount)}`;
      case "InvoicePaid":
        return `${short(e.args.payer)} paid ${short(e.args.issuer)} ${usd(e.args.amount)}`;
      case "InvoiceCancelled":
        return `${short(e.args.issuer)} cancelled the invoice`;
      case "FeedbackLeft":
        return `${short(e.args.payer)} rated agent #${e.args.agentId}: ${e.args.score}/100`;
    }
  };

  return (
    <>
      <h1>Activity</h1>
      <p className="mute">Every Quill event on Aevum, from people and agents alike.</p>
      <div className="card scroll">
        {feed.error ? (
          <p className="error">{errorText(feed.error)}</p>
        ) : feed.isLoading ? (
          <p className="mute">Reading events…</p>
        ) : events.length === 0 ? (
          <p className="mute">No events{feed.hasNextPage ? " in recent blocks" : " yet"}.</p>
        ) : (
          <table>
            <tbody>
              {events.map((e) => (
                <tr key={`${e.transactionHash}-${e.logIndex}`}>
                  <td><Link href={`/invoice/${e.args.id}`}>#{String(e.args.id)}</Link></td>
                  <td>
                    {describe(e)} {(agentOf.get(e.args.id!) ?? 0n) > 0n && <span className="pill">agent #{String(agentOf.get(e.args.id!))}</span>}
                  </td>
                  <td className="num"><a href={`${EXPLORER}/tx/${e.transactionHash}`} target="_blank" rel="noreferrer">tx</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {feed.hasNextPage && <button onClick={() => feed.fetchNextPage()} disabled={feed.isFetchingNextPage}>Load older</button>}
      </div>
    </>
  );
}
