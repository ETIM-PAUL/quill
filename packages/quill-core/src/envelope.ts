import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes, stringToBytes, type Address, type Hex } from "viem";
import type { EncryptionKeyPair } from "./keys.js";

/** Ciphertext stored off-chain. One content key, wrapped once per reader (payer and issuer). */
export interface Envelope {
  version: 1;
  alg: "x25519-hkdf-sha256+xchacha20poly1305";
  ephemeralPublicKey: Hex;
  recipients: { address: Address; nonce: Hex; wrappedKey: Hex }[];
  nonce: Hex;
  ciphertext: Hex;
}

const ALG = "x25519-hkdf-sha256+xchacha20poly1305";
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

function wrappingKey(shared: Uint8Array, ephemeral: Uint8Array, recipient: Uint8Array): Uint8Array {
  return hkdf(sha256, shared, concatBytes([ephemeral, recipient]), stringToBytes("quill/v1/wrap"), 32);
}

export function seal(plaintext: string, recipients: { address: Address; publicKey: Hex }[]): Envelope {
  if (recipients.length === 0) throw new Error("no recipients");
  const contentKey = random(32);
  const ephemeralPrivate = x25519.utils.randomSecretKey();
  const ephemeral = x25519.getPublicKey(ephemeralPrivate);
  const nonce = random(24);
  return {
    version: 1,
    alg: ALG,
    ephemeralPublicKey: bytesToHex(ephemeral),
    recipients: recipients.map((r) => {
      const publicKey = hexToBytes(r.publicKey);
      const kek = wrappingKey(x25519.getSharedSecret(ephemeralPrivate, publicKey), ephemeral, publicKey);
      const wrapNonce = random(24);
      return {
        address: r.address,
        nonce: bytesToHex(wrapNonce),
        wrappedKey: bytesToHex(xchacha20poly1305(kek, wrapNonce).encrypt(contentKey)),
      };
    }),
    nonce: bytesToHex(nonce),
    ciphertext: bytesToHex(xchacha20poly1305(contentKey, nonce).encrypt(stringToBytes(plaintext))),
  };
}

/** Throws if `reader` is not a recipient, the key is wrong or anything was tampered with. */
export function open(envelope: Envelope, reader: Address, key: EncryptionKeyPair): string {
  if (envelope.version !== 1 || envelope.alg !== ALG) throw new Error("unsupported envelope");
  const mine = envelope.recipients.find((r) => r.address.toLowerCase() === reader.toLowerCase());
  if (!mine) throw new Error("this invoice was not encrypted to your address");
  const ephemeral = hexToBytes(envelope.ephemeralPublicKey);
  const kek = wrappingKey(x25519.getSharedSecret(key.privateKey, ephemeral), ephemeral, hexToBytes(key.publicKey));
  const contentKey = xchacha20poly1305(kek, hexToBytes(mine.nonce)).decrypt(hexToBytes(mine.wrappedKey));
  const plain = xchacha20poly1305(contentKey, hexToBytes(envelope.nonce)).decrypt(hexToBytes(envelope.ciphertext));
  return new TextDecoder("utf-8", { fatal: true }).decode(plain);
}
