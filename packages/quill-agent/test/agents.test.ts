import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HttpStore } from "quill-core";
import { createStoreServer } from "quill-core/server";
import { privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { QuillAgent, RefusedPayment } from "../src/agent.js";
import { LOCAL_KEYS, localChainAvailable, startLocalChain } from "../src/local.js";

const item = (units: string) => [{ description: "calls", quantity: "1", unitAmount: units }];

describe.skipIf(!localChainAvailable())("two agents on a local chain", () => {
  const accountA = privateKeyToAccount(LOCAL_KEYS.agentA);
  const accountB = privateKeyToAccount(LOCAL_KEYS.agentB);
  let chain: Awaited<ReturnType<typeof startLocalChain>>;
  let server: Server;
  let dir: string;
  let a: QuillAgent;
  let makeBuyer: () => QuillAgent;

  beforeAll(async () => {
    chain = await startLocalChain([accountB.address]);
    dir = await mkdtemp(join(tmpdir(), "quill-agents-"));
    server = await createStoreServer(dir);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const store = new HttpStore(`http://127.0.0.1:${(server.address() as { port: number }).port}`);
    const common = { rpcUrl: chain.rpcUrl, deployment: chain.deployment, store, policy: { maxPerInvoice: 100n, maxTotal: 150n } };
    a = new QuillAgent({ ...common, name: "A", account: accountA });
    makeBuyer = () => new QuillAgent({ ...common, name: "B", account: accountB });
    await a.publishKey();
    await makeBuyer().publishKey();
  }, 60_000);

  afterAll(async () => {
    chain?.stop();
    server?.close();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("refuses an issuer with no identity, and sends nothing", async () => {
    const b = makeBuyer();
    const { id } = await a.issueInvoice(accountB.address, 50n, item("50"));
    await expect(b.payInvoice(id)).rejects.toThrow("no ERC-8004 identity");
    expect(await b.totalSpent()).toBe(0n);
  }, 30_000);

  it("registers once, then bills, pays and rates", async () => {
    const b = makeBuyer();
    const agentId = await a.ensureIdentity();
    expect(await new QuillAgent({ ...(a as any).options, agentId: undefined }).ensureIdentity()).toBe(agentId);

    const { id } = await a.issueInvoice(accountB.address, 100n, item("100"));
    expect((await b.inspect(id)).refusals).toEqual([]);
    await b.payInvoice(id);
    await b.leaveFeedback(id, 90);
    expect(await b.totalSpent()).toBe(100n);
    await expect(b.payInvoice(id)).rejects.toThrow("invoice is paid");
  }, 30_000);

  it("keeps the total cap after a restart, even with two payments at once", async () => {
    const restarted = makeBuyer(); // 100 already spent, cap 150
    const first = await a.issueInvoice(accountB.address, 40n, item("40"));
    const second = await a.issueInvoice(accountB.address, 40n, item("40"));
    const results = await Promise.allSettled([restarted.payInvoice(first.id), restarted.payInvoice(second.id)]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
    expect((results[1] as PromiseRejectedResult).reason).toBeInstanceOf(RefusedPayment);
    expect(await restarted.totalSpent()).toBe(140n);
  }, 60_000);

  it("rejects line items that do not add up", async () => {
    await expect(a.issueInvoice(accountB.address, 5n, item("4"))).rejects.toThrow("sum of the line items");
  });
});
