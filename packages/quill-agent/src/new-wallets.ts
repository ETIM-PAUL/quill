/** Creates two TEST wallets for the testnet demo in .env (gitignored) and prints only their addresses. */
import { writeFileSync } from "node:fs";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const a = generatePrivateKey();
const b = generatePrivateKey();
// "wx" fails rather than overwrite wallets that may already hold funds; 0600 = owner only.
writeFileSync(new URL("../.env", import.meta.url), `AGENT_A_KEY=${a}\nAGENT_B_KEY=${b}\n`, { flag: "wx", mode: 0o600 });
console.log(`Agent A (seller): ${privateKeyToAccount(a).address}`);
console.log(`Agent B (buyer):  ${privateKeyToAccount(b).address}`);
