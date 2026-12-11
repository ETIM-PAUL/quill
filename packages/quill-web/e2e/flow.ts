/**
 * The demo flow in real headless Chrome against the production build:
 * a local chain with the real contracts, the app's own store route, and mock EIP-1193 wallets
 * that sign with anvil's public test keys. Needs Chrome, Foundry and `forge build`.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright-core";
import { LOCAL_KEYS, startLocalChain } from "quill-agent/local";
import { createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

const root = fileURLToPath(new URL("..", import.meta.url));
const shots = process.env.SHOTS_DIR;
const PORT = 4300 + Math.floor(Math.random() * 200);
const URL_ = `http://localhost:${PORT}`;

let failures = 0;
const check = (name: string, ok: boolean, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`);
  if (!ok) failures++;
};

const seller = privateKeyToAccount(LOCAL_KEYS.agentA);
const buyer = privateKeyToAccount(LOCAL_KEYS.agentB);
const outsider = privateKeyToAccount(LOCAL_KEYS.deployer);

const chromePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find(
  (p): p is string => !!p && existsSync(p),
);
if (!chromePath) throw new Error("Chrome not found; set CHROME_PATH");

const local = await startLocalChain([buyer.address]);
const dataDir = await mkdtemp(join(tmpdir(), "quill-web-e2e-"));
const env = {
  ...process.env,
  NEXT_DIST_DIR: ".next-e2e",
  NEXT_PUBLIC_RPC_URL: local.rpcUrl,
  NEXT_PUBLIC_DEPLOYMENT: JSON.stringify(local.deployment),
  QUILL_DATA_DIR: dataDir,
};
let server: ChildProcess | undefined;
let browser: Browser | undefined;
const pageErrors: string[] = [];
/** False = the wallet broadcasts a transaction but never tells the page, as real wallets sometimes do. */
let walletReplies = true;

async function pageFor(account: PrivateKeyAccount): Promise<Page> {
  const context = await browser!.newContext({ viewport: { width: 1100, height: 900 } });
  const wallet = createWalletClient({ account, transport: http(local.rpcUrl) });
  await context.exposeFunction("__wallet", async (method: string, params: any[]) => {
    switch (method) {
      case "eth_accounts":
      case "eth_requestAccounts":
        return [account.address];
      case "eth_chainId":
        return "0xabe5";
      case "wallet_switchEthereumChain":
      case "wallet_requestPermissions":
        return null;
      case "eth_signTypedData_v4":
        return account.signTypedData(JSON.parse(params[1]));
      case "eth_sendTransaction": {
        const tx = params[0] as { to: Hex; data: Hex; gas?: Hex };
        const hash = await wallet.sendTransaction({
          chain: null,
          to: tx.to,
          data: tx.data,
          type: "legacy",
          ...(tx.gas ? { gas: BigInt(tx.gas) } : {}),
        });
        return walletReplies ? hash : new Promise(() => {});
      }
      default: {
        const res = await fetch(local.rpcUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        });
        const body = (await res.json()) as { result?: unknown; error?: { message: string } };
        if (body.error) throw new Error(body.error.message);
        return body.result;
      }
    }
  });
  await context.addInitScript(
    `window.ethereum = { isMetaMask: true, request: ({ method, params }) => window.__wallet(method, params || []), on() {}, removeListener() {} };`,
  );
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (e) => pageErrors.push(e.message));
  return page;
}

async function visit(page: Page, path: string) {
  await page.goto(URL_ + path);
  const connect = page.getByRole("banner").getByRole("button", { name: "Connect wallet" });
  await page.waitForLoadState("networkidle");
  if (await connect.isVisible()) await connect.click();
}

const text = (page: Page) => page.locator("main").innerText();

try {
  const next = join(root, "node_modules/.bin/next");
  console.log("building…");
  const built = spawnSync(next, ["build"], { cwd: root, env, encoding: "utf8" });
  if (built.status !== 0) throw new Error(built.stdout + built.stderr);
  server = spawn(next, ["start", "-p", String(PORT)], { cwd: root, env, stdio: "ignore" });
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(URL_)).ok) break;
    } catch {}
    if (i > 100) throw new Error("app did not start");
    await new Promise((r) => setTimeout(r, 200));
  }
  browser = await chromium.launch({ executablePath: chromePath, headless: true });

  const shot = async (page: Page, name: string) => {
    if (!shots) return;
    await page.waitForTimeout(1800); // let the seal finish drawing
    await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };

  const guest = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await guest.goto(URL_);
  await guest.getByRole("heading", { name: "Invoices you can check before you pay." }).waitFor();
  check("landing page explains Quill", true);
  await shot(guest, "1-landing");
  await guest.setViewportSize({ width: 390, height: 844 });
  await shot(guest, "1-landing-phone");

  const b = await pageFor(buyer);
  await visit(b, "/");
  await shot(b, "2-inbox-off");
  await b.getByRole("button", { name: "Enable inbox" }).click();
  await b.getByText("Inbox enabled").waitFor();
  check("payer enables the inbox", true);

  const a = await pageFor(seller);
  await visit(a, "/new");
  await a.getByLabel("Payer's wallet address").fill(buyer.address);
  await a.getByText("Ready to receive encrypted invoices.").waitFor();
  await a.getByText("Two signatures the first time").waitFor();
  check("first send warns of two signatures to unlock", true);
  check("new invoice confirms the payer can receive it", true);
  await a.getByLabel("Description").fill("Brand identity design");
  await a.getByLabel("Quantity").fill("2");
  await a.getByLabel("Unit price").fill("1.25");
  await a.getByLabel("Notes").fill("Thanks for the quick turnaround.");
  await shot(a, "3-new-invoice");
  walletReplies = false;
  await a.getByRole("button", { name: "Send invoice" }).click();
  await a.waitForURL(/\/invoice\/1\?sent=1$/);
  walletReplies = true;
  check("a wallet that never replies does not leave Send invoice stuck", true);
  await a.getByTestId("verified").waitFor();
  check("issuer creates an invoice and sees it Verified", (await text(a)).includes("2.50 tUSD8"));
  await a.getByRole("link", { name: "New invoice" }).click();
  await a.getByText("Already unlocked in this tab.").waitFor();
  check("a second send in the same tab needs no unlock signature", true);

  await visit(b, "/");
  await b.getByRole("link", { name: "#1" }).click();
  await shot(b, "4-invoice-sealed");
  await b.getByRole("button", { name: "Unlock and verify" }).click();
  await b.getByTestId("verified").waitFor();
  check("payer decrypts and verifies", (await text(b)).includes("Brand identity design"));
  await shot(b, "5-invoice-verified");
  await b.setViewportSize({ width: 390, height: 844 });
  await shot(b, "5-invoice-verified-phone");
  await b.setViewportSize({ width: 1100, height: 900 });

  await b.getByRole("button", { name: "Pay 2.50 tUSD8" }).click();
  await b.getByText("View the transaction").waitFor();
  await b.locator("main .stamp", { hasText: /^Paid$/ }).waitFor();
  await shot(b, "6-invoice-paid");
  check("payer pays with one permit and one transaction", true);

  await visit(a, "/");
  await a.getByRole("button", { name: "Sent" }).click();
  await a.locator(".ledger-row .status", { hasText: "Paid" }).waitFor();
  await shot(a, "7-sent");
  check("issuer sees it Paid under Sent", true);

  const o = await pageFor(outsider);
  await visit(o, "/invoice/1");
  await o.getByText("Only the payer and the issuer can read them").waitFor();
  check("outsider cannot read the line items", !(await text(o)).includes("Brand identity design"));

  await visit(o, "/activity");
  await o.getByText(/paid 0x/).waitFor();
  const feed = await text(o);
  check("activity shows created and paid", feed.includes("billed") && feed.includes("paid"));
  await shot(o, "8-activity");

  await visit(a, "/new");
  await a.getByText("One signature in your wallet. Free.").waitFor();
  check("after a reload, unlocking takes one signature", true);
  await a.getByLabel("Payer's wallet address").fill("0x000000000000000000000000000000000000dEaD");
  await a.getByText("hasn't enabled a Quill inbox").waitFor();
  await a.getByLabel("Description").fill("x");
  await a.getByLabel("Unit price").fill("1");
  await a.getByRole("button", { name: "Send invoice" }).click();
  await a.getByRole("alert").filter({ hasText: "inbox" }).waitFor();
  check("billing someone with no inbox is explained", true);

  await a.setViewportSize({ width: 390, height: 800 });
  await shot(a, "9-new-invoice-phone");
  const overflow = await a.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check("no sideways scroll on a phone", overflow <= 0, `overflow ${overflow}px`);

  check("no uncaught page errors", pageErrors.length === 0, pageErrors.join(" | "));
} catch (error) {
  console.error(error);
  failures++;
} finally {
  await browser?.close();
  server?.kill();
  local.stop();
  await rm(dataDir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
