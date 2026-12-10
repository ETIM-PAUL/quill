import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createPublicClient, createWalletClient, http, parseAbi, type Abi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import type { Deployment } from "./agent.js";

// A throwaway local chain with the real Quill contracts and a mock tUSD8. No funds, no network.
// Needs Foundry and `forge build` in contracts/.

// anvil's published test keys: worthless anywhere real.
export const LOCAL_KEYS = {
  deployer: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  agentA: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  agentB: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
} as const satisfies Record<string, Hex>;

const out = new URL("../../../contracts/out/", import.meta.url);
const anvilBin = () => [join(homedir(), ".foundry/bin/anvil"), "anvil"].find((b) => spawnSync(b, ["--version"]).status === 0);
export const localChainAvailable = () =>
  anvilBin() !== undefined && existsSync(new URL("InvoiceRegistry.sol/InvoiceRegistry.json", out));

const artifact = (name: string) => {
  const a = JSON.parse(readFileSync(new URL(`${name}.sol/${name}.json`, out), "utf8"));
  return { abi: a.abi as Abi, bytecode: a.bytecode.object as Hex };
};

export async function startLocalChain(fund: Address[]): Promise<{ rpcUrl: string; deployment: Deployment; stop(): void }> {
  if (!localChainAvailable()) throw new Error("install Foundry and run `forge build` in contracts/ first");
  const port = 8900 + Math.floor(Math.random() * 500);
  const rpcUrl = `http://127.0.0.1:${port}`;
  const anvil: ChildProcess = spawn(anvilBin()!, ["--port", String(port), "--chain-id", "44005", "--hardfork", "shanghai", "--silent"]);
  const chain = { ...foundry, id: 44005 };
  const client = createPublicClient({ chain, transport: http(rpcUrl), pollingInterval: 50 });
  const wallet = createWalletClient({ chain, transport: http(rpcUrl), account: privateKeyToAccount(LOCAL_KEYS.deployer) });

  for (let i = 0; ; i++) {
    try {
      await client.getChainId();
      break;
    } catch (error) {
      if (i > 100) {
        anvil.kill();
        throw error;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  const mined = (hash: Hex) => client.waitForTransactionReceipt({ hash });
  const deploy = async (name: string, args: unknown[] = []) =>
    (await mined(await wallet.deployContract({ ...artifact(name), args }))).contractAddress!;

  const tUSD8 = await deploy("MockUSD8");
  const IdentityRegistry = await deploy("MinimalIdentityRegistry");
  const ReputationRegistry = await deploy("MinimalReputationRegistry", [IdentityRegistry]);
  const InvoiceRegistry = await deploy("InvoiceRegistry", [tUSD8, IdentityRegistry, ReputationRegistry]);
  for (const to of fund) {
    await mined(
      await wallet.writeContract({ address: tUSD8, abi: parseAbi(["function mint(address,uint256)"]), functionName: "mint", args: [to, 10_000_000n] }),
    );
  }
  return {
    rpcUrl,
    deployment: { chainId: 44005, deployBlock: 0, tUSD8, InvoiceRegistry, IdentityRegistry },
    stop: () => void anvil.kill(),
  };
}
