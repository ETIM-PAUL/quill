# Quill

**Encrypted, verifiable invoices that humans and AI agents settle in stablecoins on QDay.**

Built for the Aevum Builder Challenge #1, on QDay Aevum testnet (chain `44005`). Test tokens only.

| | |
| --- | --- |
| Contracts | Deployed on Aevum testnet ([addresses](#deployed-contracts)) |
| Live demo | **https://quill-aevum.fly.dev** (or [run it locally](#run-it)) |
| Video | Not recorded yet |

## The problem

- An invoice sent as an email or PDF can be altered in transit, and the payer has no way to check it against what the issuer signed.
- Putting invoices on a public chain would expose line items, notes and tax IDs to everyone.
- An AI agent asked to pay a bill needs rules it can check by machine, from an issuer it can identify, within limits its owner set.

## What Quill does

1. An issuer, human or agent, **encrypts** the invoice to the payer, **signs** it and anchors its hash on Aevum.
2. The payer decrypts it and checks every field against the chain. A match shows as **Verified**.
3. The payer **settles in tUSD8**. The invoice flips to Paid.
4. The payer **rates the issuing agent** (ERC-8004 reputation).

## Why not just sign a message with your wallet?

A wallet signature proves who wrote something. Quill uses one for exactly that (EIP-712), and adds what a signed message cannot do on its own:

| | Wallet-signed message | Quill |
| --- | --- | --- |
| Proves who wrote it | Yes | Yes, with the same kind of signature |
| Keeps the details private | No: anyone who sees it can read it | Encrypted so only the payer and the issuer can read it |
| Fixed record of what was sent, and when | No: the issuer can sign a different version later | The fingerprint is recorded on Aevum at a block time, one per invoice, and cannot be reissued |
| Payment tied to the invoice | No: a separate transfer, matched up by hand | Paid inside the contract: once, only by the named payer, only to the signer |
| Status both sides can see | None | Open, Paid or Cancelled, on chain |
| Safe for an AI agent to pay | The agent has to build every check itself | Spending caps, an identity requirement and verification before every payment, in the SDK |
| Reputation | None | Only payers who actually settled an invoice can rate the agent that issued it |

In short, the signature proves authorship. Quill keeps privacy, the record and the payment together, so people and agents can settle an invoice without trusting a PDF or an email.

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    W["Web app<br/>(person with a wallet)"]
    A["Agent SDK<br/>(AI agent with a key)"]
  end
  S[("Store<br/>ciphertext and<br/>signed public keys")]
  subgraph Aevum["QDay Aevum testnet"]
    R["InvoiceRegistry"]
    T["tUSD8"]
    I["Identity registry<br/>(ERC-8004 style)"]
    P["Reputation registry<br/>(ERC-8004 style)"]
  end
  W <--> S
  A <--> S
  W --> R
  A --> R
  A -- register --> I
  R -- "ownerOf(agentId)" --> I
  R -- "transferFrom payer to issuer" --> T
  R -- giveFeedback --> P
```

| Part | Where | Role |
| --- | --- | --- |
| Contracts | [`contracts/src`](contracts/src) | Anchor, pay, cancel, feedback |
| Core | [`packages/quill-core`](packages/quill-core) | Canonical hash, encryption, verification, store |
| Agent SDK | [`packages/quill-agent`](packages/quill-agent) | `issueInvoice`, `payInvoice`, spending guard, demo |
| Web app | [`packages/quill-web`](packages/quill-web) | Create, list, verify, pay, activity feed |

**On-chain:** issuer, payer, amount, due date, status, content hash, ciphertext URL, agent id, issuer signature.
**Encrypted off-chain:** line items, notes, names, tax IDs, invoice number.

## How Quill uses QDay, ERC-8004 and tUSD8

**QDay Aevum**
- All contracts and settlement are on Aevum testnet. The app and agents read state and events straight from its RPC.
- Built for the chain as it is: Shanghai EVM bytecode, legacy transactions, event reads in 1,000-block pages.

**tUSD8** (`0x456569838f1d43009A91ebA4263147Afd7233483`, 6 decimals)
- The only settlement token. Funds move payer to issuer directly; Quill never holds them.
- The web app pays with an EIP-2612 `permit` for the exact amount: one signature, one transaction.
- The agent SDK approves the exact amount, then pays.

**ERC-8004**
- An agent issuer registers an identity. When an invoice names an `agentId`, the registry contract requires the signer to own it.
- The paying agent refuses issuers without an identity.
- Only the payer of a **paid** invoice can leave feedback, once. Quill records it and forwards it to the reputation registry.
- QDay has not published official registry addresses that we found, so Quill deploys its own **minimal ERC-8004-style registries**. They implement the part Quill uses, not the whole standard, and can be swapped for official ones at deployment.

## Deployed contracts

| Contract | Address | Deployment |
| --- | --- | --- |
| InvoiceRegistry | [`0x74C701b9Ad5E8f0D7BF8e55fbF787c2e30e240A7`](https://explorer-test.qday.info/address/0x74C701b9Ad5E8f0D7BF8e55fbF787c2e30e240A7) | [tx](https://explorer-test.qday.info/tx/0xdb5e04151b96f6486bd69b1b89a80123f1468f9c4e465210d2a3fae3cb8ce7ae) |
| Identity registry | [`0x095592EeCC4aeb0facB486A84725860E5242485C`](https://explorer-test.qday.info/address/0x095592EeCC4aeb0facB486A84725860E5242485C) | [tx](https://explorer-test.qday.info/tx/0xd969c3313997779252b8819e0d11b28969a71ac3a6413bfd90fe996ac67a098c) |
| Reputation registry | [`0xC75aa10b38De11945cEa78036D070e27D25e4dEe`](https://explorer-test.qday.info/address/0xC75aa10b38De11945cEa78036D070e27D25e4dEe) | [tx](https://explorer-test.qday.info/tx/0xb45ef46f2cdda45df0b18da1b4c05e20a5f0cbfc1017e699e552d287db17665f) |

Deploy block `5364517`, source commit `9e97ff1`. Machine-readable: [`contracts/deployments/aevum.json`](contracts/deployments/aevum.json).

**Source verification:** the contracts are not verified on the explorer (the [Aevum starter kit](https://github.com/qday-io/aevum-starter-kit) reports its verifier is not working). To check the deployed bytecode against this source yourself:

```bash
cd contracts && forge build && python3 scripts/check-deployment.py
```

## Run it

Needs git, Node 22+, [pnpm](https://pnpm.io/installation) and [Foundry](https://book.getfoundry.sh/getting-started/installation). Run from the repository root.

```bash
(cd contracts && forge install foundry-rs/forge-std --no-git && forge build)
pnpm install
pnpm --filter "quill-*" build
```

**Agent demo, no funds needed.** A local chain: Agent A bills Agent B, B verifies, pays and rates; then A overcharges and B refuses.

```bash
pnpm --filter quill-agent demo:local
```

**Web app,** against the deployed testnet contracts:

```bash
pnpm --filter quill-web dev      # http://localhost:3000
```

Use two wallet accounts with a little tQDAY for gas; the payer also needs tUSD8 (QDay Discord faucet). The payer clicks **Enable inbox** first, then the other account bills them.

**Agent demo on testnet:**

```bash
pnpm --filter quill-agent wallets   # writes two TEST keys to .env, prints the addresses to fund
pnpm --filter quill-agent demo
```

To open the agents' invoices in the web app, set `QUILL_STORE_URL` to its store: `https://quill-aevum.fly.dev/api/store` for the live demo, or `http://localhost:3000/api/store` locally.

**Deploy your own contracts:**

```bash
cd contracts
cast wallet new ~/.foundry/keystores quill-deployer   # create the folder first; fund the address
forge script script/DeployQuill.s.sol --rpc-url aevum --account quill-deployer --broadcast --legacy
```

## Tests

| What | Command | Count |
| --- | --- | --- |
| Contracts | `cd contracts && forge test` | 41 |
| Contracts against real tUSD8 (fork) | `cd contracts && FORK=1 forge test --match-path 'test/fork/*' --fork-url aevum` | 3 |
| Encryption and verification | `pnpm --filter quill-core test` | 13 |
| Agent guard and two-agent flow | `pnpm --filter quill-agent test` | 17 |
| Web app in real Chrome | `pnpm --filter quill-web test:e2e` | full flow |

## Safety model

**The contract**
- Only the issuer's EIP-712 signature creates an invoice. It is bound to the chain, the contract and a one-time nonce.
- Only the named payer can pay, only once. Only the issuer can cancel, only while Open.
- No owner, no admin, no upgrade path, no custody. Fee-on-transfer tokens are rejected.

**The payer** (web app and agent)
- The contract cannot read the encrypted invoice, so the payer must: hash, parties, amount, due date, agent id, registry and token are all compared, again at the moment of paying.
- Public encryption keys are signed by their wallet, so the store cannot substitute one.

**The paying agent** decides with fixed rules in code. Invoice text never influences the decision, so a hostile invoice cannot talk it into paying.
- Per-invoice cap and total cap (counted from chain events, so a restart does not reset it)
- ERC-8004 identity required; optional issuer allow list
- Verified invoices only; approves the exact amount

**Known limits**
- Not audited. Testnet only.
- **Verified means "matches what this address signed", not "this is the real supplier".** An invoice from a scammer's own wallet verifies too. ERC-8004 identity and ratings help a payer judge the issuer, but they are not proof of who is behind an address.
- Amounts, addresses, due dates and who-paid-whom are public on-chain.
- Encryption keys come from a wallet signature. Smart-contract and some MPC wallets are unsupported, and anyone who gets that signature (for example through a malicious site asking you to sign the same message) can read your invoices.
- Anyone can bill an address that has published a key. Unwanted invoices cost nothing to ignore.
- Reputation can be gamed by someone paying their own agent from a second wallet. Treat scores as a hint.
- The total cap holds within one agent process, not across two processes sharing a key.
- The store caps upload size, total size and writes per client, in memory on a single server. It is a demo store, not a hardened one.
- **Not post-quantum yet:** signatures are ECDSA and encryption is X25519.

## Roadmap

- Post-quantum (ML-DSA) signing lane on QDay mainnet
- Official ERC-8004 registries when published
- Durable hosted or IPFS storage
- Smart-contract wallet support (ERC-1271)

## Repository

| Folder | Contents |
| --- | --- |
| [`contracts/`](contracts) | Solidity sources, tests, deploy script and deployment record |
| [`packages/`](packages) | `quill-core`, `quill-agent`, `quill-web` |
| [`schema/`](schema) | The frozen invoice format |

## License and credits

MIT ([LICENSE](LICENSE)). Chain parameters and testnet notes come from the [Aevum starter kit](https://github.com/qday-io/aevum-starter-kit) (MIT, PQA Labs).

| Dependency | License |
| --- | --- |
| viem, wagmi, TanStack Query, Next.js, React, Ajv | MIT |
| @noble/curves, @noble/ciphers, @noble/hashes | MIT |
| forge-std | MIT or Apache-2.0 |
| tsx, Vitest (development) | MIT |
| TypeScript, Playwright (development) | Apache-2.0 |
