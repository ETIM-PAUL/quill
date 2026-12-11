import { keccak256, stringToBytes, type Address, type Hex } from "viem";
import { canonicalize, hashCanonical } from "./canonical.js";
import { open, seal, type Envelope } from "./envelope.js";
import { invoiceProblems, type Invoice } from "./invoice.js";
import { verifyKeyRecord, type EncryptionKeyPair, type TypedDataSigner } from "./keys.js";
import type { Store } from "./store.js";

export interface InvoiceInput {
  issuer: Address;
  payer: Address;
  amount: bigint;
  dueDate: bigint;
  contentHash: Hex;
  encryptedURI: string;
  agentId: bigint;
  nonce: bigint;
}

/** The on-chain fields verification compares against (a subset of getInvoice). */
export type AnchoredInvoice = Omit<InvoiceInput, "nonce">;

/**
 * Issuer side: validate, hash, encrypt to payer and issuer, upload.
 * Returns what to sign and send to createInvoice.
 */
export async function prepareInvoice(
  invoice: Invoice,
  issuerKey: EncryptionKeyPair,
  store: Store,
  nonce: bigint = BigInt(keccak256(stringToBytes(invoice.salt))),
): Promise<InvoiceInput> {
  const problems = invoiceProblems(invoice);
  if (problems.length) throw new Error(`invalid invoice: ${problems.join("; ")}`);

  const payer = invoice.payer.address;
  const record = await store.getKey(payer);
  if (!record) throw new Error("the payer has not published a Quill encryption key yet");
  // The store is untrusted: check the payer really signed this key.
  if (!(await verifyKeyRecord(record, payer, invoice.chainId))) throw new Error("payer key record is not signed by the payer");

  const canonical = canonicalize(invoice);
  const envelope = seal(canonical, [
    { address: payer, publicKey: record.publicKey },
    { address: invoice.issuer.address, publicKey: issuerKey.publicKey },
  ]);
  const encryptedURI = await store.putBlob(new TextEncoder().encode(JSON.stringify(envelope)));

  return {
    issuer: invoice.issuer.address,
    payer,
    amount: BigInt(invoice.amount),
    dueDate: BigInt(invoice.dueDate ?? 0),
    contentHash: hashCanonical(canonical),
    encryptedURI,
    agentId: BigInt(invoice.issuer.agentId ?? "0"),
    nonce,
  };
}

/** EIP-712 signature the contract checks (docs/invoice-spec.md section 4). */
export function signInvoice(signer: TypedDataSigner, input: InvoiceInput, registry: Address, chainId: number): Promise<Hex> {
  const { encryptedURI, ...rest } = input;
  return signer.signTypedData({
    domain: { name: "Quill", version: "1", chainId, verifyingContract: registry },
    types: {
      Invoice: [
        { name: "issuer", type: "address" },
        { name: "payer", type: "address" },
        { name: "amount", type: "uint128" },
        { name: "dueDate", type: "uint64" },
        { name: "contentHash", type: "bytes32" },
        { name: "uriHash", type: "bytes32" },
        { name: "agentId", type: "uint256" },
        { name: "nonce", type: "uint256" },
      ],
    },
    primaryType: "Invoice",
    message: { ...rest, uriHash: keccak256(stringToBytes(encryptedURI)) },
  });
}

export interface Verification {
  /** True only if there are no problems. Never pay when false. */
  verified: boolean;
  problems: string[];
  /** Present once decryption and parsing succeeded, even if a later check failed. */
  invoice?: Invoice;
  /** Hash of the decrypted text, to compare with the on-chain `contentHash`. */
  computedHash?: Hex;
}

/**
 * Reader side: fetch, decrypt, recompute the hash and cross-check every field against the chain.
 * Never throws for bad invoice data; the reasons are in `problems`.
 * `anchored` must come from the registry named in `expected`.
 */
export async function openAndVerify(
  anchored: AnchoredInvoice,
  reader: Address,
  key: EncryptionKeyPair,
  store: Store,
  expected: { chainId: number; registry: Address; token: Address },
): Promise<Verification> {
  let text: string;
  let value: unknown;
  try {
    const envelope = JSON.parse(new TextDecoder().decode(await store.getBlob(anchored.encryptedURI))) as Envelope;
    text = open(envelope, reader, key);
    value = JSON.parse(text);
  } catch (error) {
    return { verified: false, problems: [`could not read the invoice: ${(error as Error).message}`] };
  }

  const problems: string[] = [];
  const computedHash = hashCanonical(text);
  if (computedHash !== anchored.contentHash.toLowerCase()) problems.push("content hash does not match the chain");
  const shape = invoiceProblems(value);
  if (shape.length) return { verified: false, problems: [...problems, ...shape], computedHash };

  const inv = value as Invoice;
  if (canonicalize(inv) !== text) problems.push("invoice is not in canonical form");
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  if (!same(inv.issuer.address, anchored.issuer)) problems.push("issuer does not match the chain");
  if (!same(inv.payer.address, anchored.payer)) problems.push("payer does not match the chain");
  if (BigInt(inv.amount) !== anchored.amount) problems.push("amount does not match the chain");
  if (BigInt(inv.dueDate ?? 0) !== anchored.dueDate) problems.push("due date does not match the chain");
  if (BigInt(inv.issuer.agentId ?? "0") !== anchored.agentId) problems.push("agent id does not match the chain");
  if (inv.chainId !== expected.chainId) problems.push("invoice is for a different chain");
  if (!same(inv.registry, expected.registry)) problems.push("invoice names a different registry");
  if (!same(inv.currency.address, expected.token)) problems.push("invoice names a different token");

  return { verified: problems.length === 0, problems, invoice: inv, computedHash };
}
