import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { join } from "node:path";
import { isAddress } from "viem";
import { verifyKeyRecord, type KeyRecord } from "./keys.js";
import { blobId, MAX_BLOB_BYTES } from "./store.js";

async function readBody(req: IncomingMessage, limit: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size <= limit) chunks.push(chunk as Buffer); // keep draining so the 413 can be delivered
  }
  return size <= limit ? Buffer.concat(chunks) : null;
}

/**
 * A minimal content-addressed store for ciphertext and signed key records. It sees no plaintext.
 * It has size limits but no rate limiting: put one in front of it before exposing it widely.
 */
export async function createStoreServer(dataDir: string): Promise<Server> {
  const blobs = join(dataDir, "blobs");
  const keys = join(dataDir, "keys");
  await mkdir(blobs, { recursive: true });
  await mkdir(keys, { recursive: true });

  return createServer(async (req, res) => {
    const send = (status: number, body: string | Buffer = "", type = "application/json") => {
      res.writeHead(status, {
        "content-type": type,
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET,POST,PUT",
        "x-content-type-options": "nosniff",
      });
      res.end(body);
    };
    try {
      const path = new URL(req.url ?? "/", "http://store").pathname;
      if (req.method === "OPTIONS") return send(204);

      if (req.method === "POST" && path === "/blobs") {
        const body = await readBody(req, MAX_BLOB_BYTES);
        if (!body?.length) return send(body ? 400 : 413);
        const id = blobId(body);
        await writeFile(join(blobs, id), body);
        return send(201, JSON.stringify({ id }));
      }

      const blob = /^\/blobs\/([0-9a-f]{64})$/.exec(path);
      if (req.method === "GET" && blob) {
        const data = await readFile(join(blobs, blob[1]!)).catch(() => null);
        return data ? send(200, data, "application/octet-stream") : send(404);
      }

      if (req.method === "PUT" && path === "/keys") {
        const body = await readBody(req, 4096);
        if (!body) return send(413);
        let record: KeyRecord;
        try {
          record = JSON.parse(body.toString("utf8")) as KeyRecord;
        } catch {
          return send(400);
        }
        // Only the wallet itself can set its key.
        if (!isAddress(record?.address, { strict: false }) || !(await verifyKeyRecord(record, record.address))) {
          return send(403);
        }
        await writeFile(join(keys, record.address.toLowerCase()), JSON.stringify(record));
        return send(204);
      }

      const key = /^\/keys\/(0x[0-9a-fA-F]{40})$/.exec(path);
      if (req.method === "GET" && key) {
        const data = await readFile(join(keys, key[1]!.toLowerCase())).catch(() => null);
        return data ? send(200, data) : send(404);
      }

      return send(404);
    } catch {
      return send(500);
    }
  });
}
