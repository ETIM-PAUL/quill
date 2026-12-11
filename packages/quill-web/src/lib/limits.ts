import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Backend } from "quill-core/server";

// Abuse limits for a public store. In memory, so they assume a single server process.
const PER_CLIENT_PER_MINUTE = 20;
const MAX_STORE_BYTES = 500 * 1024 * 1024;
const MAX_FILES = 50_000;

let windowStart = 0;
let hits = new Map<string, number>();

/** True while this client may still write in the current minute. */
export function allowWrite(client: string, now = Date.now()): boolean {
  if (now - windowStart >= 60_000) {
    windowStart = now;
    hits = new Map();
  }
  const count = (hits.get(client) ?? 0) + 1;
  hits.set(client, count);
  return count <= PER_CLIENT_PER_MINUTE;
}

async function usage(dir: string) {
  let bytes = 0;
  let files = 0;
  for (const folder of ["blobs", "keys"]) {
    for (const name of await readdir(join(dir, folder)).catch(() => [])) {
      bytes += (await stat(join(dir, folder, name))).size;
      files += 1;
    }
  }
  return { bytes, files };
}

/** Refuses writes once the store is full, so uploads cannot fill the disk. */
export function capped(backend: Backend, dataDir: string, maxBytes = MAX_STORE_BYTES, maxFiles = MAX_FILES): Backend {
  let used: Promise<{ bytes: number; files: number }> | undefined;
  return {
    read: (key) => backend.read(key),
    async write(key, data) {
      const total = await (used ??= usage(dataDir));
      if (total.bytes + data.length > maxBytes || total.files >= maxFiles) throw new Error("store is full");
      await backend.write(key, data);
      total.bytes += data.length;
      total.files += 1;
    },
  };
}
