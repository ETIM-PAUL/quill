import { createStoreServer } from "./server.js";

const port = Number(process.env.PORT ?? 8787);
const dataDir = process.env.QUILL_DATA_DIR ?? ".quill-store";
const server = await createStoreServer(dataDir);
server.listen(port, () => console.log(`Quill store on http://localhost:${port} (data in ${dataDir})`));
