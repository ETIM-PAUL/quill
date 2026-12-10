import { invoiceRegistryAbi, STATUS } from "quill-core";
import { createPublicClient, http, parseAbi, type Address } from "viem";
import { chain, deployment, RPC_URL } from "./config";

export const client = createPublicClient({ chain, transport: http(RPC_URL, { batch: true }), pollingInterval: 1000, cacheTime: 0 });

export const tokenAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function nonces(address) view returns (uint256)",
]);
const identityAbi = parseAbi(["function ownerOf(uint256 agentId) view returns (address)"]);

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

export const agentOwner = (agentId: bigint): Promise<Address | null> =>
  client
    .readContract({ address: deployment.IdentityRegistry, abi: identityAbi, functionName: "ownerOf", args: [agentId] })
    .catch(() => null);

/** Aevum rejects eth_getLogs over more than 1,000 blocks, so read backwards in pages. */
const SPAN = 1000n;
const PAGES_PER_LOAD = 20;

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
  return { events, next: to >= floor ? to : null };
}
