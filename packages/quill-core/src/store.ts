import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, type Address } from "viem";
import type { KeyRecord } from "./keys.js";

export const MAX_BLOB_BYTES = 256 * 1024;

/** Where ciphertext and public key records live. Nothing in it needs to be trusted. */
export interface Store {
  putBlob(data: Uint8Array): Promise<string>;
  getBlob(uri: string): Promise<Uint8Array>;
  putKey(record: KeyRecord): Promise<void>;
  getKey(address: Address): Promise<KeyRecord | null>;
}

export const blobId = (data: Uint8Array) => bytesToHex(sha256(data)).slice(2);

/** Client for the Quill store server (src/server.ts). */
export class HttpStore implements Store {
  private readonly base: string;

  constructor(baseUrl: string) {
    this.base = baseUrl.replace(/\/+$/, "");
  }

  async putBlob(data: Uint8Array): Promise<string> {
    const res = await this.request(`${this.base}/blobs`, { method: "POST", body: data as BodyInit });
    const { id } = (await res.json()) as { id: string };
    if (id !== blobId(data)) throw new Error("store returned the wrong id");
    return `${this.base}/blobs/${id}`;
  }

  /**
   * The URI comes from the chain, so an issuer chooses it. Only its content id is used, and the
   * blob is always fetched from THIS store, so a hostile invoice cannot make an agent call
   * arbitrary or internal addresses. Because blobs are content-addressed, the same store reached
   * through another hostname (e.g. a custom domain) resolves to the same file.
   */
  async getBlob(uri: string): Promise<Uint8Array> {
    const id = /\/blobs\/([0-9a-f]{64})$/.exec(uri)?.[1];
    if (!id) throw new Error("encryptedURI does not point to a blob in the trusted store");
    const data = new Uint8Array(await (await this.request(`${this.base}/blobs/${id}`)).arrayBuffer());
    if (data.length > MAX_BLOB_BYTES) throw new Error("blob too large");
    if (blobId(data) !== id) throw new Error("blob does not match its id");
    return data;
  }

  async putKey(record: KeyRecord): Promise<void> {
    await this.request(`${this.base}/keys`, { method: "PUT", body: JSON.stringify(record) });
  }

  async getKey(address: Address): Promise<KeyRecord | null> {
    const res = await fetch(`${this.base}/keys/${address.toLowerCase()}`, this.options());
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`store error ${res.status}`);
    return (await res.json()) as KeyRecord;
  }

  private options(init: RequestInit = {}): RequestInit {
    return { ...init, redirect: "error", signal: AbortSignal.timeout(10_000) };
  }

  private async request(url: string, init?: RequestInit): Promise<Response> {
    const res = await fetch(url, this.options(init));
    if (!res.ok) throw new Error(`store error ${res.status}`);
    return res;
  }
}
