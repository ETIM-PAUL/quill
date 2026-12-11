import { fileBackend, handleStore } from "quill-core/server";
import { allowWrite, capped } from "../../../../lib/limits";

// Ciphertext and signed key records. Local disk: use a host with a persistent volume.
const dataDir = process.env.QUILL_DATA_DIR || ".quill-store";
const backend = capped(fileBackend(dataDir), dataDir);

async function handle(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  if (request.method === "POST" || request.method === "PUT") {
    // Fly's proxy sets this header and overwrites anything the client sends.
    const client = request.headers.get("fly-client-ip") ?? "local";
    if (!allowWrite(client)) return new Response(null, { status: 429, headers: { "retry-after": "60" } });
  }
  return handleStore(request, `/${path.join("/")}`, backend);
}

export { handle as GET, handle as POST, handle as PUT, handle as OPTIONS };
