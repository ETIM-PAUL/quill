import type { Address } from "viem";

/** Limits set by the agent's owner. Nothing inside an invoice can change them. */
export interface SpendingPolicy {
  /** Largest single invoice, in tUSD8 base units. */
  maxPerInvoice: bigint;
  /** Most the agent may spend through this registry in total, counted from chain events. */
  maxTotal: bigint;
  /** If set, only these issuers are paid. */
  allowedIssuers?: Address[];
  /** Refuse issuers without an ERC-8004 identity. Default true. */
  requireAgentIdentity?: boolean;
}

export interface PaymentFacts {
  me: Address;
  issuer: Address;
  payer: Address;
  amount: bigint;
  status: "None" | "Open" | "Paid" | "Cancelled";
  agentId: bigint;
  /** Current owner of `agentId` in the identity registry, or null if unknown. */
  agentOwner: Address | null;
  /** Problems from decrypting and cross-checking the invoice. */
  problems: string[];
  alreadySpent: bigint;
  balance: bigint;
}

/** Every reason not to pay. An empty list means the agent may pay. */
export function refusals(f: PaymentFacts, p: SpendingPolicy): string[] {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const reasons: string[] = [];
  if (f.status !== "Open") reasons.push(`invoice is ${f.status === "None" ? "unknown" : f.status.toLowerCase()}`);
  if (!same(f.payer, f.me)) reasons.push("invoice is not addressed to this agent");
  reasons.push(...f.problems.map((x) => `not verified: ${x}`));
  if (f.amount > p.maxPerInvoice) reasons.push("above the per-invoice spending cap");
  if (f.alreadySpent + f.amount > p.maxTotal) reasons.push("would exceed the total spending cap");
  if (p.allowedIssuers && !p.allowedIssuers.some((a) => same(a, f.issuer))) reasons.push("issuer is not on the allow list");
  if (p.requireAgentIdentity !== false) {
    if (f.agentId === 0n) reasons.push("issuer has no ERC-8004 identity");
    else if (!f.agentOwner || !same(f.agentOwner, f.issuer)) reasons.push("issuer does not own the ERC-8004 identity it claims");
  }
  if (f.balance < f.amount) reasons.push("insufficient tUSD8 balance");
  return reasons;
}
