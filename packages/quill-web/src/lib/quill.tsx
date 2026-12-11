"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createKeyRecord, deriveEncryptionKey, HttpStore, type EncryptionKeyPair, type TypedDataSigner } from "quill-core";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { Address, Hex } from "viem";
import { useAccount, useWalletClient } from "wagmi";
import { client } from "./chainData";
import { chain } from "./config";

export const store = () => new HttpStore(`${window.location.origin}/api/store`);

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
  /** Simulates, sends as a legacy transaction and waits for it. */
  send(request: Record<string, unknown>): Promise<Hex>;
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
    async (request: Record<string, unknown>) => {
      if (!wallet || !address || !ready) throw new Error("Connect a wallet on QDay Aevum first.");
      const simulation = await client.simulateContract({ ...(request as any), account: address });
      const hash = await wallet.writeContract({ ...(simulation.request as any), account: address, type: "legacy" });
      const receipt = await client.waitForTransactionReceipt({ hash });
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
