import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, recoverTypedDataAddress, stringToBytes, type Address, type Hex } from "viem";

export const AEVUM_CHAIN_ID = 44005;

/** Anything that can sign EIP-712: a viem local account, or a wallet client bound to an account. */
export interface TypedDataSigner {
  address: Address;
  signTypedData(data: any): Promise<Hex>;
}

export interface EncryptionKeyPair {
  privateKey: Uint8Array;
  publicKey: Hex;
}

/** What a user publishes so others can encrypt to them. Self-authenticating. */
export interface KeyRecord {
  version: 1;
  chainId: number;
  address: Address;
  publicKey: Hex;
  signature: Hex;
}

const domain = (chainId: number) => ({ name: "Quill Encryption", version: "1", chainId }) as const;

const derivationRequest = (chainId: number) =>
  ({
    domain: domain(chainId),
    types: { UnlockInbox: [{ name: "warning", type: "string" }] },
    primaryType: "UnlockInbox",
    message: { warning: "Signing this unlocks your private Quill invoices. Only sign it inside Quill." },
  }) as const;

const publishRequest = (chainId: number, publicKey: Hex) =>
  ({
    domain: domain(chainId),
    types: { EncryptionKey: [{ name: "publicKey", type: "bytes32" }] },
    primaryType: "EncryptionKey",
    message: { publicKey },
  }) as const;

/**
 * Derives the X25519 key from a wallet signature, so browser wallets (which never expose private
 * keys) and agents work the same way. It depends on the wallet signing deterministically
 * (RFC 6979, true for common EOA wallets); smart-contract and some MPC wallets are not supported.
 * Anyone holding this signature can read the user's invoices: never log, store or send it.
 */
export async function deriveEncryptionKey(signer: TypedDataSigner, chainId = AEVUM_CHAIN_ID): Promise<EncryptionKeyPair> {
  const signature = await signer.signTypedData(derivationRequest(chainId));
  // Drop the recovery byte: wallets differ on 0/1 versus 27/28.
  const material = hexToBytes(signature).slice(0, 64);
  const privateKey = hkdf(sha256, material, undefined, stringToBytes("quill/v1/x25519"), 32);
  return { privateKey, publicKey: bytesToHex(x25519.getPublicKey(privateKey)) };
}

export async function createKeyRecord(signer: TypedDataSigner, publicKey: Hex, chainId = AEVUM_CHAIN_ID): Promise<KeyRecord> {
  const signature = await signer.signTypedData(publishRequest(chainId, publicKey));
  return { version: 1, chainId, address: signer.address, publicKey, signature };
}

/** True only if `record.address` itself signed this public key. */
export async function verifyKeyRecord(record: KeyRecord, expected: Address, chainId = AEVUM_CHAIN_ID): Promise<boolean> {
  try {
    if (record.version !== 1 || record.chainId !== chainId) return false;
    if (record.address.toLowerCase() !== expected.toLowerCase()) return false;
    const recovered = await recoverTypedDataAddress({
      ...publishRequest(chainId, record.publicKey),
      signature: record.signature,
    });
    return recovered.toLowerCase() === expected.toLowerCase();
  } catch {
    return false;
  }
}
