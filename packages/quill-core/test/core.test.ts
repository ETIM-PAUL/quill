import { mkdtemp, readFile, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  canonicalize,
  createKeyRecord,
  deriveEncryptionKey,
  hashCanonical,
  HttpStore,
  invoiceProblems,
  open,
  openAndVerify,
  prepareInvoice,
  randomSalt,
  seal,
  verifyKeyRecord,
  type AnchoredInvoice,
  type Invoice,
} from "../src/index.js";
import { createStoreServer } from "../src/server.js";

const issuer = privateKeyToAccount(generatePrivateKey());
const payer = privateKeyToAccount(generatePrivateKey());
const stranger = privateKeyToAccount(generatePrivateKey());
const expected = {
  chainId: 44005,
  registry: "0x74C701b9Ad5E8f0D7BF8e55fbF787c2e30e240A7",
  token: "0x456569838f1d43009A91ebA4263147Afd7233483",
} as const;

const invoice = (): Invoice => ({
  version: 1,
  salt: randomSalt(),
  chainId: 44005,
  registry: expected.registry,
  currency: { symbol: "tUSD8", address: expected.token, decimals: 6 },
  issuer: { address: issuer.address, name: "Agent A", taxId: "SECRET-TAX-ID" },
  payer: { address: payer.address },
  amount: "2500000",
  issuedAt: 1_800_000_000,
  lineItems: [{ description: "API calls", quantity: "1000", unitAmount: "2500" }],
  notes: "private note",
});

let server: Server;
let dir: string;
let store: HttpStore;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "quill-store-"));
  server = await createStoreServer(dir);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  store = new HttpStore(`http://127.0.0.1:${(server.address() as { port: number }).port}`);
});

afterAll(async () => {
  server.close();
  await rm(dir, { recursive: true, force: true });
});

async function anchoredFor(inv: Invoice): Promise<AnchoredInvoice> {
  const payerKey = await deriveEncryptionKey(payer);
  await store.putKey(await createKeyRecord(payer, payerKey.publicKey));
  const { nonce: _nonce, ...anchored } = await prepareInvoice(inv, await deriveEncryptionKey(issuer), store);
  return anchored;
}

describe("canonical JSON", () => {
  it("sorts keys, drops undefined and ignores insertion order", () => {
    expect(canonicalize({ b: 1, a: [true, null, "é\n"], c: undefined })).toBe('{"a":[true,null,"é\\n"],"b":1}');
    expect(hashCanonical(canonicalize({ a: 1, b: 2 }))).toBe(hashCanonical(canonicalize({ b: 2, a: 1 })));
  });

  it("rejects values JSON would silently mangle", () => {
    expect(() => canonicalize({ a: 1n })).toThrow();
    expect(() => canonicalize({ a: NaN })).toThrow();
    expect(() => canonicalize({ a: new Date() })).toThrow();
  });

  it("keeps the bundled schema identical to the frozen one", async () => {
    const read = async (p: string) => JSON.parse(await readFile(new URL(p, import.meta.url), "utf8"));
    expect(await read("../src/invoice.schema.json")).toEqual(await read("../../../schema/invoice.schema.json"));
  });

  it("validates the example and rejects a wrong total", async () => {
    const example = JSON.parse(await readFile(new URL("../../../schema/example.invoice.json", import.meta.url), "utf8"));
    expect(invoiceProblems(example)).toEqual([]);
    expect(invoiceProblems({ ...example, amount: "1" })).toHaveLength(1);
  });
});

describe("keys and envelopes", () => {
  it("derives the same key from the same wallet and a different one per wallet", async () => {
    expect((await deriveEncryptionKey(payer)).publicKey).toBe((await deriveEncryptionKey(payer)).publicKey);
    expect((await deriveEncryptionKey(payer)).publicKey).not.toBe((await deriveEncryptionKey(issuer)).publicKey);
  });

  it("only accepts a key record signed by its owner", async () => {
    const attackerKey = (await deriveEncryptionKey(stranger)).publicKey;
    const forged = { ...(await createKeyRecord(stranger, attackerKey)), address: payer.address };
    expect(await verifyKeyRecord(forged, payer.address)).toBe(false);
    await expect(store.putKey(forged)).rejects.toThrow("403");
  });

  it("opens for recipients only and detects tampering", async () => {
    const key = await deriveEncryptionKey(payer);
    const envelope = seal("hello", [{ address: payer.address, publicKey: key.publicKey }]);
    expect(open(envelope, payer.address, key)).toBe("hello");
    const other = await deriveEncryptionKey(stranger);
    expect(() => open(envelope, stranger.address, other)).toThrow("not encrypted to your address");
    expect(() => open(envelope, payer.address, other)).toThrow();
    const flipped = envelope.ciphertext.slice(0, -1) + (envelope.ciphertext.endsWith("0") ? "1" : "0");
    expect(() => open({ ...envelope, ciphertext: flipped as `0x${string}` }, payer.address, key)).toThrow();
  });
});

describe("issue and verify", () => {
  it("verifies for both payer and issuer, and the store never sees plaintext", async () => {
    const inv = invoice();
    const anchored = await anchoredFor(inv);
    const stored = new TextDecoder().decode(await store.getBlob(anchored.encryptedURI));
    expect(stored).not.toContain("SECRET-TAX-ID");
    expect(stored).not.toContain("private note");
    for (const who of [payer, issuer]) {
      const result = await openAndVerify(anchored, who.address, await deriveEncryptionKey(who), store, expected);
      expect(result.problems).toEqual([]);
      expect(result.verified).toBe(true);
      expect(result.invoice).toEqual(inv);
    }
  });

  it("flags every field that differs from the chain", async () => {
    const anchored = await anchoredFor(invoice());
    const key = await deriveEncryptionKey(payer);
    const cases: [Partial<AnchoredInvoice>, string][] = [
      [{ amount: 1n }, "amount"],
      [{ contentHash: `0x${"11".repeat(32)}` }, "content hash"],
      [{ issuer: stranger.address }, "issuer"],
      [{ dueDate: 5n }, "due date"],
      [{ agentId: 9n }, "agent id"],
    ];
    for (const [change, word] of cases) {
      const result = await openAndVerify({ ...anchored, ...change }, payer.address, key, store, expected);
      expect(result.verified).toBe(false);
      expect(result.problems.join()).toContain(word);
    }
    const wrongRegistry = await openAndVerify(anchored, payer.address, key, store, {
      ...expected,
      registry: stranger.address,
    });
    expect(wrongRegistry.verified).toBe(false);
  });

  it("opens a blob linked through another hostname of the same store", async () => {
    const anchored = await anchoredFor(invoice());
    const alias = anchored.encryptedURI.replace(/^http:\/\/127\.0\.0\.1:\d+/, "https://quill.example");
    const result = await openAndVerify({ ...anchored, encryptedURI: alias }, payer.address, await deriveEncryptionKey(payer), store, expected);
    expect(result.problems).toEqual([]);
    expect(result.verified).toBe(true);
  });

  it("only ever fetches from its own store, whatever host the URI names", async () => {
    const anchored = await anchoredFor(invoice());
    const id = anchored.encryptedURI.split("/").pop();
    const elsewhere = await openAndVerify(
      { ...anchored, encryptedURI: `http://169.254.169.254/blobs/${id}` },
      payer.address,
      await deriveEncryptionKey(payer),
      store,
      expected,
    );
    expect(elsewhere.invoice).toBeDefined(); // served by the trusted store, not the address in the URI
  });

  it("will not fetch a URI outside the trusted store", async () => {
    const anchored = await anchoredFor(invoice());
    const result = await openAndVerify(
      { ...anchored, encryptedURI: "http://169.254.169.254/latest/meta-data" },
      payer.address,
      await deriveEncryptionKey(payer),
      store,
      expected,
    );
    expect(result.verified).toBe(false);
    expect(result.problems[0]).toContain("trusted store");
  });

  it("refuses to issue to a payer with no published key", async () => {
    const inv = { ...invoice(), payer: { address: stranger.address } };
    await expect(prepareInvoice(inv, await deriveEncryptionKey(issuer), store)).rejects.toThrow("not published");
  });

  it("rejects an oversized upload", async () => {
    await expect(store.putBlob(new Uint8Array(256 * 1024 + 1))).rejects.toThrow("413");
  });
});
