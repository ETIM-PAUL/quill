import { fileBackend, handleStore } from "quill-core/server";

// Ciphertext and signed key records. Local disk: use a host with a persistent volume.
const backend = fileBackend(process.env.QUILL_DATA_DIR || ".quill-store");

async function handle(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  return handleStore(request, `/${path.join("/")}`, backend);
}

export { handle as GET, handle as POST, handle as PUT, handle as OPTIONS };
