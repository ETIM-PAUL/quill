import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { handleStore, type Backend } from "./handler.js";

export { handleStore, type Backend };

/** Files on disk. Keys are produced by the handler's strict routes, never taken raw from a URL. */
export function fileBackend(dataDir: string): Backend {
  return {
    read: (key) => readFile(join(dataDir, key)).catch(() => null),
    async write(key, data) {
      const file = join(dataDir, key);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, data);
    },
  };
}

/** Stand-alone Node server over `fileBackend`. */
export async function createStoreServer(dataDir: string): Promise<Server> {
  const backend = fileBackend(dataDir);
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://store");
      const hasBody = req.method !== "GET" && req.method !== "HEAD";
      const request = new Request(url, {
        method: req.method,
        ...(hasBody ? { body: Readable.toWeb(req) as ReadableStream, duplex: "half" } : {}),
      } as RequestInit);
      const response = await handleStore(request, url.pathname, backend);
      const headers: Record<string, string> = {};
      response.headers.forEach((value, name) => (headers[name] = value));
      res.writeHead(response.status, headers);
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      res.writeHead(500).end();
    }
  });
}
