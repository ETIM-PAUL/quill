import { isAddress } from "viem";
import { verifyKeyRecord, type KeyRecord } from "./keys.js";
import { blobId, MAX_BLOB_BYTES } from "./store.js";

/** Persistence behind the store. Keys are "blobs/<sha256>" and "keys/<address>". */
export interface Backend {
  read(key: string): Promise<Uint8Array | null>;
  write(key: string, data: Uint8Array): Promise<void>;
}

const HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,PUT",
  "x-content-type-options": "nosniff",
};

function reply(status: number, body: Uint8Array | string | null = null, type = "application/json"): Response {
  return new Response(body as BodyInit | null, { status, headers: { ...HEADERS, "content-type": type } });
}

async function readBody(request: Request, limit: number): Promise<Uint8Array | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size <= limit) chunks.push(value); // keep draining so the 413 can be delivered
  }
  if (size > limit) return null;
  const body = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.length;
  }
  return body;
}

/**
 * The store's HTTP behaviour, independent of the server hosting it. It sees no plaintext.
 * It has size limits but no rate limiting: put one in front of it before exposing it widely.
 * `path` is relative to the store's base URL, e.g. "/blobs".
 */
export async function handleStore(request: Request, path: string, backend: Backend): Promise<Response> {
  try {
    const { method } = request;
    if (method === "OPTIONS") return reply(204);

    if (method === "POST" && path === "/blobs") {
      const body = await readBody(request, MAX_BLOB_BYTES);
      if (!body?.length) return reply(body ? 400 : 413);
      const id = blobId(body);
      await backend.write(`blobs/${id}`, body);
      return reply(201, JSON.stringify({ id }));
    }

    const blob = /^\/blobs\/([0-9a-f]{64})$/.exec(path);
    if (method === "GET" && blob) {
      const data = await backend.read(`blobs/${blob[1]}`);
      return data ? reply(200, data, "application/octet-stream") : reply(404);
    }

    if (method === "PUT" && path === "/keys") {
      const body = await readBody(request, 4096);
      if (!body) return reply(413);
      let record: KeyRecord;
      try {
        record = JSON.parse(new TextDecoder().decode(body)) as KeyRecord;
      } catch {
        return reply(400);
      }
      // Only the wallet itself can set its key.
      if (!isAddress(record?.address, { strict: false }) || !(await verifyKeyRecord(record, record.address))) {
        return reply(403);
      }
      await backend.write(`keys/${record.address.toLowerCase()}`, body);
      return reply(204);
    }

    const key = /^\/keys\/(0x[0-9a-fA-F]{40})$/.exec(path);
    if (method === "GET" && key) {
      const data = await backend.read(`keys/${key[1]!.toLowerCase()}`);
      return data ? reply(200, data) : reply(404);
    }

    return reply(404);
  } catch {
    return reply(500);
  }
}
