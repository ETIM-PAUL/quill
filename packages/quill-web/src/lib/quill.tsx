"use client";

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
  signer?: TypedDataSigner;
  /** Decryption key for the connected account, once unlocked. Held in memory only. */
  key?: EncryptionKeyPair;
  /** Derives the key (one signature) and publishes the public half if needed (a second one). */
  unlock(): Promise<EncryptionKeyPair>;
  /** Simulates, sends as a legacy transaction and waits for it. */
  send(request: Record<string, unknown>): Promise<Hex>;
}

const Context = createContext<Quill | null>(null);

export function QuillProvider({ children }: { children: ReactNode }) {
  const { address, chainId } = useAccount();
  const { data: wallet } = useWalletClient();
  const [keys, setKeys] = useState<Record<string, EncryptionKeyPair>>({});
  const ready = Boolean(address && wallet && chainId === chain.id);

  const signer = useMemo<TypedDataSigner | undefined>(
    () =>
      ready && wallet && address
        ? { address, signTypedData: (data: any) => wallet.signTypedData({ account: address, ...data }) }
        : undefined,
    [ready, wallet, address],
  );

  const unlock = useCallback(async () => {
    if (!signer) throw new Error("connect a wallet on Aevum first");
    const cached = keys[signer.address];
    const key = cached ?? (await deriveEncryptionKey(signer, chain.id));
    const published = await store().getKey(signer.address);
    if (published?.publicKey !== key.publicKey) await store().putKey(await createKeyRecord(signer, key.publicKey, chain.id));
    if (!cached) setKeys((k) => ({ ...k, [signer.address]: key }));
    return key;
  }, [signer, keys]);

  const send = useCallback(
    async (request: Record<string, unknown>) => {
      if (!wallet || !address || !ready) throw new Error("connect a wallet on Aevum first");
      const simulation = await client.simulateContract({ ...(request as any), account: address });
      const hash = await wallet.writeContract({ ...(simulation.request as any), account: address, type: "legacy" });
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error(`transaction ${hash} reverted`);
      return hash;
    },
    [wallet, address, ready],
  );

  const value = { address, ready, signer, key: address ? keys[address] : undefined, unlock, send };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useQuill(): Quill {
  const value = useContext(Context);
  if (!value) throw new Error("QuillProvider missing");
  return value;
}
