"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createKeyRecord, deriveEncryptionKey, HttpStore, invoiceRegistryAbi, type EncryptionKeyPair, type TypedDataSigner } from "quill-core";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { Address, Hex } from "viem";
import { useAccount, useWalletClient } from "wagmi";
import { client } from "./chainData";
import { chain, deployment } from "./config";

export const store = () => new HttpStore(`${window.location.origin}/api/store`);

/** The registry event that proves a transaction landed, even if the wallet never answers. */
export interface Landing {
  eventName: "InvoiceCreated" | "InvoicePaid" | "InvoiceCancelled" | "FeedbackLeft";
  args: Record<string, unknown>;
  /** Narrows by a field that is not indexed. */
  match?(args: Record<string, unknown>): boolean;
}

/** Some wallets broadcast a transaction and never reply, so the chain is watched at the same time. */
async function firstSeen(fromWallet: Promise<Hex>, fromChain: () => Promise<Hex | undefined>): Promise<Hex> {
  let settled = false;
  const watch = async () => {
    while (!settled) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      const hash = await fromChain().catch(() => undefined);
      if (hash) return hash;
    }
    return fromWallet;
  };
  try {
    return await Promise.race([fromWallet, watch()]);
  } finally {
    settled = true;
  }
}

interface Quill {
  address?: Address;
  /** Connected AND on Aevum. */
  ready: boolean;
  wrongNetwork: boolean;
  signer?: TypedDataSigner;
  /** Whether the connected address has published an encryption key, i.e. can receive invoices. */
  inbox: "unknown" | "off" | "on";
  /** Decryption key for the connected account, once unlocked. Held in memory only. */
  key?: EncryptionKeyPair;
  /** Derives the key (one signature) and publishes the public half if needed (a second one). */
  unlock(): Promise<EncryptionKeyPair>;
  /** Simulates, sends as a legacy transaction and waits for it. `onSent` runs once it is broadcast. */
  send(request: Record<string, unknown>, landing: Landing, onSent: () => void): Promise<Hex>;
}

const Context = createContext<Quill | null>(null);

export function QuillProvider({ children }: { children: ReactNode }) {
  const queries = useQueryClient();
  const { address, chainId } = useAccount();
  const { data: wallet } = useWalletClient();
  const [keys, setKeys] = useState<Record<string, EncryptionKeyPair>>({});
  const ready = Boolean(address && wallet && chainId === chain.id);

  const published = useQuery({
    queryKey: ["inbox", address],
    queryFn: async () => (await store().getKey(address!)) ?? null,
    enabled: Boolean(address),
  });

  const signer = useMemo<TypedDataSigner | undefined>(
    () =>
      ready && wallet && address
        ? { address, signTypedData: (data: any) => wallet.signTypedData({ account: address, ...data }) }
        : undefined,
    [ready, wallet, address],
  );

  const unlock = useCallback(async () => {
    if (!signer) throw new Error("Connect a wallet on QDay Aevum first.");
    const cached = keys[signer.address];
    const key = cached ?? (await deriveEncryptionKey(signer, chain.id));
    const record = await store().getKey(signer.address);
    if (record?.publicKey !== key.publicKey) {
      await store().putKey(await createKeyRecord(signer, key.publicKey, chain.id));
      await queries.invalidateQueries({ queryKey: ["inbox", signer.address] });
    }
    if (!cached) setKeys((k) => ({ ...k, [signer.address]: key }));
    return key;
  }, [signer, keys, queries]);

  const send = useCallback(
    async (request: Record<string, unknown>, landing: Landing, onSent: () => void) => {
      if (!wallet || !address || !ready) throw new Error("Connect a wallet on QDay Aevum first.");
      const simulation = await client.simulateContract({ ...(request as any), account: address });
      const fromBlock = await client.getBlockNumber();
      const hash = await firstSeen(
        wallet.writeContract({ ...(simulation.request as any), account: address, type: "legacy" }),
        async () => {
          const logs = (await client.getContractEvents({
            address: deployment.InvoiceRegistry,
            abi: invoiceRegistryAbi,
            eventName: landing.eventName,
            args: landing.args,
            fromBlock,
          } as any)) as unknown as { args: Record<string, unknown>; transactionHash: Hex }[];
          return logs.find((log) => landing.match?.(log.args) ?? true)?.transactionHash;
        },
      );
      onSent();
      const receipt = await client.waitForTransactionReceipt({ hash }).catch(() => {
        throw new Error("Your transaction was sent, but Aevum has not confirmed it yet. Don't send it again: check Activity in a few minutes.");
      });
      if (receipt.status !== "success") throw new Error(`Transaction ${hash} failed on chain.`);
      return hash;
    },
    [wallet, address, ready],
  );

  const inbox = !address || published.isLoading ? "unknown" : published.data ? "on" : "off";
  const value: Quill = {
    address,
    ready,
    wrongNetwork: Boolean(address && chainId !== chain.id),
    signer,
    inbox,
    key: address ? keys[address] : undefined,
    unlock,
    send,
  };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useQuill(): Quill {
  const value = useContext(Context);
  if (!value) throw new Error("QuillProvider missing");
  return value;
}
