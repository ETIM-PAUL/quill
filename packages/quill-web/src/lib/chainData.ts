import { invoiceRegistryAbi, STATUS } from "quill-core";
import { createPublicClient, http, parseAbi, type Address } from "viem";
import { chain, deployment, RPC_URL } from "./config";

export const client = createPublicClient({ chain, transport: http(RPC_URL, { batch: true }), pollingInterval: 1000, cacheTime: 0 });

export const tokenAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function nonces(address) view returns (uint256)",
]);
const identityAbi = parseAbi(["function ownerOf(uint256 agentId) view returns (address)"]);
const reputationAbi = parseAbi(["function getSummary(uint256 agentId) view returns (uint256 count, int256 sum)"]);

export async function getInvoice(id: bigint) {
  const record = await client.readContract({
    address: deployment.InvoiceRegistry,
    abi: invoiceRegistryAbi,
    functionName: "getInvoice",
    args: [id],
  });
  return { ...record, id, statusName: STATUS[record.status] ?? "None" };
}

export type OnchainInvoice = Awaited<ReturnType<typeof getInvoice>>;

/** The newest 200 invoices, read directly from contract storage. Enough for a testnet demo. */
export async function recentInvoices(): Promise<OnchainInvoice[]> {
  const last = await client.readContract({ address: deployment.InvoiceRegistry, abi: invoiceRegistryAbi, functionName: "nextId" });
  const ids: bigint[] = [];
  for (let id = last; id > 0n && ids.length < 200; id--) ids.push(id);
  return Promise.all(ids.map(getInvoice));
}

export const balanceOf = (address: Address) =>
  client.readContract({ address: deployment.tUSD8, abi: tokenAbi, functionName: "balanceOf", args: [address] });

export const agentOwner = (agentId: bigint): Promise<Address | null> =>
  client
    .readContract({ address: deployment.IdentityRegistry, abi: identityAbi, functionName: "ownerOf", args: [agentId] })
    .catch(() => null);

/** Ratings from Quill's reputation registry. null if none is configured or it cannot be read. */
export async function agentReputation(agentId: bigint): Promise<{ count: number; average: number } | null> {
  if (!deployment.ReputationRegistry) return null;
  try {
    const [count, sum] = await client.readContract({
      address: deployment.ReputationRegistry,
      abi: reputationAbi,
      functionName: "getSummary",
      args: [agentId],
    });
    return { count: Number(count), average: count ? Math.round(Number(sum) / Number(count)) : 0 };
  } catch {
    return null;
  }
}

/** Aevum rejects eth_getLogs over more than 1,000 blocks, so read backwards in pages. */
const SPAN = 1000n;
const PAGES_PER_LOAD = 20;
const blockTimes = new Map<bigint, number>();

export async function activityBefore(cursor: bigint | null) {
  let to = cursor ?? (await client.getBlockNumber());
  const floor = BigInt(deployment.deployBlock);
  const ranges: [bigint, bigint][] = [];
  while (to >= floor && ranges.length < PAGES_PER_LOAD) {
    const from = to - SPAN + 1n > floor ? to - SPAN + 1n : floor;
    ranges.push([from, to]);
    to = from - 1n;
  }
  const pages = await Promise.all(
    ranges.map(([fromBlock, toBlock]) =>
      client.getContractEvents({ address: deployment.InvoiceRegistry, abi: invoiceRegistryAbi, fromBlock, toBlock, strict: true }),
    ),
  );
  const events = pages.flat().sort((a, b) => Number(b.blockNumber - a.blockNumber) || b.logIndex - a.logIndex);
  const missing = [...new Set(events.map((e) => e.blockNumber))].filter((n) => !blockTimes.has(n));
  await Promise.all(
    missing.map(async (blockNumber) => blockTimes.set(blockNumber, Number((await client.getBlock({ blockNumber })).timestamp))),
  );
  return {
    events: events.map((e) => ({ ...e, time: blockTimes.get(e.blockNumber) ?? 0 })),
    next: to >= floor ? to : null,
  };
}
