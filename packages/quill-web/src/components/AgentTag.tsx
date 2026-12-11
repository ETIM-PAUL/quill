"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { agentOwner, agentReputation } from "../lib/chainData";

/** ERC-8004 identity of an issuing agent: who owns it, and how payers rated it. */
export function AgentTag({ agentId, issuer }: { agentId: bigint; issuer: Address }) {
  const owner = useQuery({ queryKey: ["agent", String(agentId)], queryFn: () => agentOwner(agentId) });
  const rep = useQuery({ queryKey: ["reputation", String(agentId)], queryFn: () => agentReputation(agentId) });
  if (owner.isLoading) return <span className="agent-tag">Agent #{String(agentId)}</span>;
  if (owner.data?.toLowerCase() !== issuer.toLowerCase()) {
    return <span className="agent-tag warn">Agent #{String(agentId)} is not owned by this issuer</span>;
  }
  const ratings = rep.data?.count ? `, rated ${rep.data.average}/100 by ${rep.data.count} payer${rep.data.count === 1 ? "" : "s"}` : ", no ratings yet";
  return (
    <span className="agent-tag" title="ERC-8004 agent identity, checked on Aevum">
      AI agent #{String(agentId)}
      {ratings}
    </span>
  );
}
