import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createPublicClient, createWalletClient, http, parseAbi, type Abi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createKeyRecord,
  deriveEncryptionKey,
  HttpStore,
  invoiceRegistryAbi,
  openAndVerify,
  prepareInvoice,
  randomSalt,
  signInvoice,
  STATUS,
  type Invoice,
} from "../src/index.js";
import { createStoreServer } from "../src/server.js";

// Needs Foundry and `forge build` in contracts/. Skipped otherwise.
const anvilBin = [join(homedir(), ".foundry/bin/anvil"), "anvil"].find((b) => spawnSync(b, ["--version"]).status === 0);
const out = new URL("../../../contracts/out/", import.meta.url);
const ready = anvilBin !== undefined && existsSync(new URL("InvoiceRegistry.sol/InvoiceRegistry.json", out));
const artifact = (name: string, file = name) => {
  const a = JSON.parse(readFileSync(new URL(`${file}.sol/${name}.json`, out), "utf8"));
  return { abi: a.abi as Abi, bytecode: a.bytecode.object as Hex };
};

// anvil's published test keys.
const issuer = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const payer = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");

describe.skipIf(!ready)("end to end on a local chain with the real contracts", () => {
  const port = 8600 + Math.floor(Math.random() * 300);
  const transport = http(`http://127.0.0.1:${port}`);
  const chain = { ...foundry, id: 44005 };
  const client = createPublicClient({ chain, transport, pollingInterval: 50 });
  const wallet = createWalletClient({ chain, transport });
  let anvil: ChildProcess;
  let server: Server;
  let dir: string;
  let store: HttpStore;

  beforeAll(async () => {
    anvil = spawn(anvilBin!, ["--port", String(port), "--chain-id", "44005", "--hardfork", "shanghai", "--silent"]);
    for (let i = 0; ; i++) {
      try {
        await client.getChainId();
        break;
      } catch (error) {
        if (i > 100) throw error;
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    dir = await mkdtemp(join(tmpdir(), "quill-chain-"));
    server = await createStoreServer(dir);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    store = new HttpStore(`http://127.0.0.1:${(server.address() as { port: number }).port}`);
  }, 30_000);

  afterAll(async () => {
    anvil?.kill();
    server?.close();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  const mined = async (hash: Hex) => {
    const receipt = await client.waitForTransactionReceipt({ hash });
    expect(receipt.status).toBe("success");
    return receipt;
  };
  const deploy = async (a: { abi: Abi; bytecode: Hex }, args: unknown[] = []): Promise<Address> =>
    (await mined(await wallet.deployContract({ ...a, args, account: issuer }))).contractAddress!;

  it("creates, verifies and pays an encrypted invoice", async () => {
    const usdArtifact = artifact("MockUSD8");
    const token = await deploy(usdArtifact);
    const identity = await deploy(artifact("MinimalIdentityRegistry"));
    const registry = await deploy(artifact("InvoiceRegistry"), [token, identity, "0x0000000000000000000000000000000000000000"]);
    const usd = parseAbi(["function mint(address,uint256)", "function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)"]);

    const payerKey = await deriveEncryptionKey(payer);
    await store.putKey(await createKeyRecord(payer, payerKey.publicKey));

    const invoice: Invoice = {
      version: 1,
      salt: randomSalt(),
      chainId: 44005,
      registry,
      currency: { symbol: "tUSD8", address: token, decimals: 6 },
      issuer: { address: issuer.address },
      payer: { address: payer.address },
      amount: "2500000",
      issuedAt: Math.floor(Date.now() / 1000),
      dueDate: Math.floor(Date.now() / 1000) + 86_400,
      lineItems: [{ description: "work", quantity: "1", unitAmount: "2500000" }],
    };
    const input = await prepareInvoice(invoice, await deriveEncryptionKey(issuer), store);
    const signature = await signInvoice(issuer, input, registry, 44005);
    await mined(
      await wallet.writeContract({ address: registry, abi: invoiceRegistryAbi, functionName: "createInvoice", args: [input, signature], account: issuer }),
    );

    const read = () => client.readContract({ address: registry, abi: invoiceRegistryAbi, functionName: "getInvoice", args: [1n] });
    const anchored = await read();
    const result = await openAndVerify(anchored, payer.address, payerKey, store, { chainId: 44005, registry, token });
    expect(result.problems).toEqual([]);
    expect(result.verified).toBe(true);

    await mined(await wallet.writeContract({ address: token, abi: usd, functionName: "mint", args: [payer.address, 2_500_000n], account: payer }));
    await mined(await wallet.writeContract({ address: token, abi: usd, functionName: "approve", args: [registry, 2_500_000n], account: payer }));
    await mined(await wallet.writeContract({ address: registry, abi: invoiceRegistryAbi, functionName: "payInvoice", args: [1n], account: payer }));
    expect(STATUS[(await read()).status]).toBe("Paid");
    expect(await client.readContract({ address: token, abi: usd, functionName: "balanceOf", args: [issuer.address] })).toBe(2_500_000n);
  }, 60_000);
});
