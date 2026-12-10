import { describe, expect, it } from "vitest";
import { refusals, type PaymentFacts } from "../src/policy.js";

const me = "0x00000000000000000000000000000000000000B2";
const seller = "0x00000000000000000000000000000000000000A1";
const other = "0x00000000000000000000000000000000000000C3";
const ok: PaymentFacts = {
  me,
  issuer: seller,
  payer: me,
  amount: 100n,
  status: "Open",
  agentId: 1n,
  agentOwner: seller,
  problems: [],
  alreadySpent: 0n,
  balance: 1_000n,
};
const policy = { maxPerInvoice: 100n, maxTotal: 250n };

describe("spending guard", () => {
  it("allows a clean invoice at the cap", () => expect(refusals(ok, policy)).toEqual([]));

  it.each<[string, Partial<PaymentFacts>, string]>([
    ["over the cap", { amount: 101n }, "per-invoice"],
    ["over the total", { alreadySpent: 151n }, "total spending cap"],
    ["no identity", { agentId: 0n, agentOwner: null }, "no ERC-8004 identity"],
    ["identity moved", { agentOwner: other }, "does not own"],
    ["unknown identity", { agentOwner: null }, "does not own"],
    ["unverified", { problems: ["content hash does not match the chain"] }, "not verified"],
    ["already paid", { status: "Paid" }, "paid"],
    ["cancelled", { status: "Cancelled" }, "cancelled"],
    ["someone else's", { payer: other }, "not addressed"],
    ["broke", { balance: 99n }, "insufficient"],
  ])("refuses: %s", (_name, change, word) => {
    expect(refusals({ ...ok, ...change }, policy).join()).toContain(word);
  });

  it("applies an allow list", () => {
    expect(refusals(ok, { ...policy, allowedIssuers: [other] }).join()).toContain("allow list");
    expect(refusals(ok, { ...policy, allowedIssuers: [seller] })).toEqual([]);
  });

  it("can be told to accept human issuers", () => {
    expect(refusals({ ...ok, agentId: 0n, agentOwner: null }, { ...policy, requireAgentIdentity: false })).toEqual([]);
  });
});
