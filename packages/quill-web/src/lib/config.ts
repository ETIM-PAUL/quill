import { defineChain, type Address } from "viem";
import aevum from "../../../../contracts/deployments/aevum.json";

export interface Deployment {
  chainId: number;
  deployBlock: number;
  tUSD8: Address;
  InvoiceRegistry: Address;
  IdentityRegistry: Address;
  ReputationRegistry?: Address;
}

export const deployment: Deployment = process.env.NEXT_PUBLIC_DEPLOYMENT
  ? (JSON.parse(process.env.NEXT_PUBLIC_DEPLOYMENT) as Deployment)
  : (aevum as unknown as Deployment);

export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL || "https://rpc-test.qday.info";
export const EXPLORER = "https://explorer-test.qday.info";
export const FAUCET = "https://discord.gg/bYPhjmrSfK";

export const chain = defineChain({
  id: deployment.chainId,
  name: "QDay Aevum Testnet",
  nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
  blockExplorers: { default: { name: "Aevum explorer", url: EXPLORER } },
});
