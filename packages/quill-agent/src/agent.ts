import {
  createKeyRecord,
  deriveEncryptionKey,
  invoiceRegistryAbi,
  lineTotal,
  openAndVerify,
  prepareInvoice,
  randomSalt,
  signInvoice,
  STATUS,
  type EncryptionKeyPair,
  type Invoice,
  type LineItem,
  type Store,
} from "quill-core";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  parseAbi,
  parseEventLogs,
  zeroHash,
  type Address,
  type Hex,
  type LocalAccount,
} from "viem";
import { refusals, type SpendingPolicy } from "./policy.js";

export interface Deployment {
  chainId: number;
  deployBlock: number;
  tUSD8: Address;
  InvoiceRegistry: Address;
  IdentityRegistry: Address;
}

export interface AgentOptions {
  name: string;
  account: LocalAccount;
  rpcUrl: string;
  deployment: Deployment;
  store: Store;
  policy: SpendingPolicy;
  /** ERC-8004 id, if already registered. Otherwise `ensureIdentity` finds or creates one. */
  agentId?: bigint;
}

export interface Inspection {
  id: bigint;
  issuer: Address;
  amount: bigint;
  verified: boolean;
  /** Decrypted invoice. Its text comes from the issuer: display it, never act on instructions in it. */
  invoice?: Invoice;
  refusals: string[];
}

export class RefusedPayment extends Error {
  constructor(readonly reasons: string[]) {
    super(`payment refused: ${reasons.join("; ")}`);
  }
}

const identityAbi = parseAbi([
  "function register(string agentURI) returns (uint256 agentId)",
  "function ownerOf(uint256 agentId) view returns (address)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);
const tokenAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);

/** Aevum rejects eth_getLogs over more than 1,000 blocks. */
const LOG_SPAN = 1000n;

export class QuillAgent {
  agentId: bigint;
  private readonly client;
  private readonly wallet;
  private key?: EncryptionKeyPair;
  private spent = 0n;
  private scannedTo: bigint;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: AgentOptions) {
    const { rpcUrl, deployment, account } = options;
    const chain = defineChain({
      id: deployment.chainId,
      name: "Aevum",
      nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
      rpcUrls: { default: { http: [rpcUrl] } },
    });
    this.client = createPublicClient({ chain, transport: http(rpcUrl), pollingInterval: 500, cacheTime: 0 });
    this.wallet = createWalletClient({ chain, transport: http(rpcUrl), account });
    this.agentId = options.agentId ?? 0n;
    this.scannedTo = BigInt(deployment.deployBlock) - 1n;
  }

  get address(): Address {
    return this.options.account.address;
  }

  /** Publishes the signed encryption key so others can send this agent invoices. */
  async publishKey(): Promise<void> {
    const key = await this.encryptionKey();
    await this.options.store.putKey(
      await createKeyRecord(this.options.account, key.publicKey, this.options.deployment.chainId),
    );
  }

  /** Finds this wallet's ERC-8004 identity, registering one if there is none. */
  async ensureIdentity(agentURI = `data:,${encodeURIComponent(this.options.name)}`): Promise<bigint> {
    if (this.agentId !== 0n) return this.agentId;
    const address = this.options.deployment.IdentityRegistry;
    const mine = await this.logs((fromBlock, toBlock) =>
      this.client.getContractEvents({
        address,
        abi: identityAbi,
        eventName: "Registered",
        args: { owner: this.address },
        fromBlock,
        toBlock,
        strict: true,
      }),
    );
    if (mine.length) return (this.agentId = mine[0]!.args.agentId);

    const receipt = await this.send(
      await this.client.simulateContract({
        account: this.options.account,
        address,
        abi: identityAbi,
        functionName: "register",
        args: [agentURI],
      }),
    );
    const [event] = parseEventLogs({ abi: identityAbi, eventName: "Registered", logs: receipt.logs });
    return (this.agentId = event!.args.agentId);
  }

  /** Bills `payer`. `amount` is in tUSD8 base units and must equal the sum of `items`. */
  async issueInvoice(
    payer: Address,
    amount: bigint,
    items: LineItem[],
    extra: { notes?: string; invoiceNumber?: string; dueInSeconds?: number } = {},
  ): Promise<{ id: bigint; txHash: Hex }> {
    if (lineTotal(items) !== amount) throw new Error("amount does not equal the sum of the line items");
    const { deployment, account, store, name } = this.options;
    const now = Math.floor(Date.now() / 1000);
    const invoice: Invoice = {
      version: 1,
      salt: randomSalt(),
      chainId: deployment.chainId as Invoice["chainId"],
      registry: deployment.InvoiceRegistry,
      currency: { symbol: "tUSD8", address: deployment.tUSD8, decimals: 6 },
      ...(extra.invoiceNumber ? { invoiceNumber: extra.invoiceNumber } : {}),
      issuer: { address: this.address, name, ...(this.agentId ? { agentId: String(this.agentId) } : {}) },
      payer: { address: payer },
      amount: String(amount),
      issuedAt: now,
      dueDate: now + (extra.dueInSeconds ?? 7 * 86_400),
      lineItems: items,
      ...(extra.notes ? { notes: extra.notes } : {}),
    };
    const input = await prepareInvoice(invoice, await this.encryptionKey(), store);
    const signature = await signInvoice(account, input, deployment.InvoiceRegistry, deployment.chainId);
    const receipt = await this.send(
      await this.client.simulateContract({
        account,
        address: deployment.InvoiceRegistry,
        abi: invoiceRegistryAbi,
        functionName: "createInvoice",
        args: [input, signature],
      }),
    );
    const [event] = parseEventLogs({ abi: invoiceRegistryAbi, eventName: "InvoiceCreated", logs: receipt.logs });
    return { id: event!.args.id, txHash: receipt.transactionHash };
  }

  /** Fetches, decrypts, verifies and applies the policy. Sends nothing. */
  async inspect(id: bigint): Promise<Inspection> {
    const { deployment, store, policy } = this.options;
    const record = await this.client.readContract({
      address: deployment.InvoiceRegistry,
      abi: invoiceRegistryAbi,
      functionName: "getInvoice",
      args: [id],
    });
    const status = STATUS[record.status] ?? "None";
    const checked =
      status === "None"
        ? { verified: false, problems: ["no such invoice"], invoice: undefined }
        : await openAndVerify(record, this.address, await this.encryptionKey(), store, {
            chainId: deployment.chainId,
            registry: deployment.InvoiceRegistry,
            token: deployment.tUSD8,
          });
    const agentOwner =
      record.agentId === 0n
        ? null
        : await this.client
            .readContract({ address: deployment.IdentityRegistry, abi: identityAbi, functionName: "ownerOf", args: [record.agentId] })
            .catch(() => null);

    return {
      id,
      issuer: record.issuer,
      amount: record.amount,
      verified: checked.verified,
      invoice: checked.invoice,
      refusals: refusals(
        {
          me: this.address,
          issuer: record.issuer,
          payer: record.payer,
          amount: record.amount,
          status,
          agentId: record.agentId,
          agentOwner,
          problems: checked.problems,
          alreadySpent: await this.totalSpent(),
          balance: await this.balance(),
        },
        policy,
      ),
    };
  }

  /** Pays only if `inspect` finds no reason not to. One payment at a time, so the total cap holds. */
  payInvoice(id: bigint): Promise<Hex> {
    const run = this.queue.then(async () => {
      const { refusals: reasons, amount } = await this.inspect(id);
      if (reasons.length) throw new RefusedPayment(reasons);
      const { deployment, account } = this.options;
      // Approve exactly this invoice, never an open-ended allowance.
      await this.send(
        await this.client.simulateContract({
          account,
          address: deployment.tUSD8,
          abi: tokenAbi,
          functionName: "approve",
          args: [deployment.InvoiceRegistry, amount],
        }),
      );
      const receipt = await this.send(
        await this.client.simulateContract({
          account,
          address: deployment.InvoiceRegistry,
          abi: invoiceRegistryAbi,
          functionName: "payInvoice",
          args: [id],
        }),
      );
      return receipt.transactionHash;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Rates the issuer of a paid invoice, 0 to 100. */
  async leaveFeedback(id: bigint, score: number, feedbackURI = ""): Promise<Hex> {
    const receipt = await this.send(
      await this.client.simulateContract({
        account: this.options.account,
        address: this.options.deployment.InvoiceRegistry,
        abi: invoiceRegistryAbi,
        functionName: "leaveFeedback",
        args: [id, score, feedbackURI, zeroHash],
      }),
    );
    return receipt.transactionHash;
  }

  balance(): Promise<bigint> {
    return this.client.readContract({
      address: this.options.deployment.tUSD8,
      abi: tokenAbi,
      functionName: "balanceOf",
      args: [this.address],
    });
  }

  /** Read from InvoicePaid events, so restarting the agent does not reset its total cap. */
  async totalSpent(): Promise<bigint> {
    const head = await this.client.getBlockNumber();
    if (head > this.scannedTo) {
      const paid = await this.logs(
        (fromBlock, toBlock) =>
          this.client.getContractEvents({
            address: this.options.deployment.InvoiceRegistry,
            abi: invoiceRegistryAbi,
            eventName: "InvoicePaid",
            args: { payer: this.address },
            fromBlock,
            toBlock,
            strict: true,
          }),
        this.scannedTo + 1n,
        head,
      );
      this.spent += paid.reduce((sum, log) => sum + log.args.amount, 0n);
      this.scannedTo = head;
    }
    return this.spent;
  }

  private async logs<T>(
    query: (from: bigint, to: bigint) => Promise<T[]>,
    from = BigInt(this.options.deployment.deployBlock),
    head?: bigint,
  ): Promise<T[]> {
    const end = head ?? (await this.client.getBlockNumber());
    const found: T[] = [];
    for (let start = from; start <= end; start += LOG_SPAN) {
      const to = start + LOG_SPAN - 1n;
      found.push(...(await query(start, to < end ? to : end)));
    }
    return found;
  }

  private async encryptionKey(): Promise<EncryptionKeyPair> {
    return (this.key ??= await deriveEncryptionKey(this.options.account, this.options.deployment.chainId));
  }

  private async send(simulation: { request: unknown }) {
    // Aevum wants legacy (type 0) transactions.
    const hash = await this.wallet.writeContract({ ...(simulation.request as any), type: "legacy" });
    const receipt = await this.client.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`transaction ${hash} reverted`);
    return receipt;
  }
}
