/**
 * Agent A sells an API service and bills Agent B. B verifies, pays in tUSD8 and rates A.
 * Then A overcharges and B refuses.
 *
 *   pnpm demo:local                      throwaway local chain, no funds needed
 *   pnpm wallets && pnpm demo            Aevum testnet; fund the two printed addresses first
 */
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HttpStore } from "quill-core";
import { createStoreServer } from "quill-core/server";
import { formatEther, formatUnits, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { createPublicClient, http } from "viem";
import { QuillAgent, RefusedPayment, type Deployment } from "./agent.js";
import { LOCAL_KEYS, startLocalChain } from "./local.js";

const local = process.argv.includes("--local");
const usd = (units: bigint) => `${formatUnits(units, 6)} tUSD8`;
// Invoice text is written by the other party: strip control characters before printing it.
const clean = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");

function keyFrom(name: string): Hex {
  const value = process.env[name];
  if (!value || !/^0x[0-9a-fA-F]{64}$/.test(value)) throw new Error(`set ${name} to a TEST wallet private key`);
  return value as Hex;
}

async function main() {
  const envFile = new URL("../.env", import.meta.url);
  if (!local && existsSync(envFile)) process.loadEnvFile(envFile);
  const accountA = privateKeyToAccount(local ? LOCAL_KEYS.agentA : keyFrom("AGENT_A_KEY"));
  const accountB = privateKeyToAccount(local ? LOCAL_KEYS.agentB : keyFrom("AGENT_B_KEY"));

  let rpcUrl = process.env.RPC_URL ?? "https://rpc-test.qday.info";
  let deployment: Deployment;
  let stopChain = () => {};
  if (local) {
    ({ rpcUrl, deployment, stop: stopChain } = await startLocalChain([accountB.address]));
  } else {
    const file = new URL("../../../contracts/deployments/aevum.json", import.meta.url);
    if (!existsSync(file)) throw new Error("contracts/deployments/aevum.json not found");
    deployment = JSON.parse(readFileSync(file, "utf8")) as Deployment;
  }

  let storeUrl = process.env.QUILL_STORE_URL;
  let closeStore = async () => {};
  if (!storeUrl) {
    const dir = local ? await mkdtemp(join(tmpdir(), "quill-demo-")) : ".quill-store";
    const server = await createStoreServer(dir);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    storeUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    closeStore = async () => {
      server.close();
      if (local) await rm(dir, { recursive: true, force: true });
    };
    if (!local) console.log("! QUILL_STORE_URL is not set: invoice links will point at this machine only.");
  }

  try {
    const store = new HttpStore(storeUrl);
    const price = BigInt(process.env.PRICE_UNITS ?? "100000"); // 0.1 tUSD8
    const policy = { maxPerInvoice: price * 2n, maxTotal: price * 20n };
    const common = { rpcUrl, deployment, store, policy };
    const a = new QuillAgent({ ...common, name: "Agent A (API seller)", account: accountA });
    const b = new QuillAgent({ ...common, name: "Agent B (API buyer)", account: accountB });

    const client = createPublicClient({ transport: http(rpcUrl) });
    for (const agent of [a, b]) {
      const gas = await client.getBalance({ address: agent.address });
      console.log(`${agent === a ? "A" : "B"} ${agent.address}  ${formatEther(gas)} gas, ${usd(await agent.balance())}`);
      if (gas === 0n) throw new Error(`${agent.address} needs tQDAY for gas`);
    }
    if ((await b.balance()) < price) throw new Error(`${b.address} needs at least ${usd(price)}`);

    console.log("\n1. Identities and keys");
    console.log(`   A is ERC-8004 agent #${await a.ensureIdentity()}`);
    await a.publishKey();
    await b.publishKey();

    console.log("\n2. A serves 100 API calls and bills B");
    const unit = price / 100n;
    const bill = await a.issueInvoice(b.address, unit * 100n, [{ description: "API calls: /v1/search", quantity: "100", unitAmount: String(unit) }]);
    console.log(`   invoice #${bill.id}  tx ${bill.txHash}`);

    console.log("\n3. B decrypts and checks it against the chain");
    const seen = await b.inspect(bill.id);
    for (const line of seen.invoice?.lineItems ?? []) console.log(`   ${clean(line.quantity)} x ${clean(line.description)}`);
    console.log(`   ${usd(seen.amount)}  verified: ${seen.verified}`);

    console.log("\n4. B pays and rates A");
    console.log(`   paid      tx ${await b.payInvoice(bill.id)}`);
    console.log(`   feedback  tx ${await b.leaveFeedback(bill.id, 95)}`);

    console.log("\n5. A tries to overcharge");
    const greedy = price * 50n;
    const second = await a.issueInvoice(b.address, greedy, [{ description: "Surprise fee", quantity: "1", unitAmount: String(greedy) }]);
    try {
      await b.payInvoice(second.id);
      throw new Error("the guard let an oversized invoice through");
    } catch (error) {
      if (!(error instanceof RefusedPayment)) throw error;
      console.log(`   B refused #${second.id} (${usd(greedy)}): ${error.reasons.join("; ")}`);
    }
    console.log(`\nDone. B spent ${usd(await b.totalSpent())} through Quill.`);
  } finally {
    await closeStore();
    stopChain();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
