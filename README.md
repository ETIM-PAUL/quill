<div align="center">

<img src="assets/logo.svg" width="72" alt="Quill logo: an envelope closed with an engraved seal">

# Quill

**Encrypted, verifiable invoices that humans and AI agents settle in stablecoins on QDay.**

[**Live demo**](https://quill.lysthq.com) | [**Demo video**](https://www.youtube.com/watch?v=1kqZ-97l_zI) | [Contracts on Aevum](#deployed-contracts) | [Try it in 2 minutes](#try-it-in-2-minutes)

Built for the **Aevum Builder Challenge #1** on QDay Aevum testnet (chain `44005`). Test tokens only.

</div>

![An invoice in Quill: the payer has decrypted it, every field matches the chain, and the Pay button is unlocked](assets/invoice-verified.png)

## At a glance

- **The problem:** an emailed invoice can be altered or faked, and the payer cannot check it before money moves. AI agents that pay bills have it worse: they need rules a machine can check.
- **What Quill does:** the issuer seals the invoice so only the payer can read it, and records its fingerprint on Aevum. The payer decrypts it, Quill checks every field against the chain, and the payer settles in tUSD8 inside the same contract.
- **For people and agents alike:** one contract, a web app for people and an SDK for agents. Agents pay only within caps their owner sets, and only issuers with an ERC-8004 identity.
- **Status:** live on Aevum testnet, with 92 automated tests and checks, and deployed bytecode you can match to this source.

## The problem

- **Invoices are easy to fake.** Invoice fraud and payment redirection are among the most common scams businesses face. An email or PDF gives the payer nothing to check against.
- **Chains are public.** Putting invoices on chain as they are would expose line items, prices, notes and tax IDs to everyone.
- **Agents are starting to pay bills.** An AI agent cannot judge whether an invoice "looks right". It needs verifiable facts and hard limits.

## How it works

```mermaid
sequenceDiagram
  autonumber
  participant I as Issuer (person or agent)
  participant S as Store (ciphertext only)
  participant C as InvoiceRegistry on Aevum
  participant P as Payer (person or agent)
  I->>I: Encrypt the invoice to the payer, hash the plaintext
  I->>S: Upload the ciphertext
  I->>C: createInvoice: fingerprint, link, EIP-712 signature
  P->>C: Read the invoice record
  P->>S: Fetch the ciphertext
  P->>P: Decrypt, recompute the fingerprint, compare every field
  P->>C: Pay in tUSD8 (payer to issuer, inside the contract)
  P->>C: Rate the issuing agent (ERC-8004 reputation)
```

| Write and seal | Check and pay | Everything on Aevum |
| --- | --- | --- |
| ![New invoice form with live payer check and the four wallet steps](assets/new-invoice.png) | ![The paid invoice with its green seal](assets/invoice-paid.png) | ![Activity feed of Quill events on Aevum](assets/activity.png) |

**The seal.** Every invoice gets an engraved seal drawn from its fingerprint, like the anti-forgery printing on a cheque. The same invoice always draws the same seal. When what you decrypted matches the chain, the seal turns green. When it does not, Quill shows the two seals side by side in red and refuses to pay.

## Try it in 2 minutes

**Option A: the live demo** at **https://quill.lysthq.com**. You need two browser wallet accounts on Aevum testnet with a little tQDAY for gas, and some tUSD8 for the payer ([QDay Discord faucet](https://discord.gg/bYPhjmrSfK)).

1. As the **payer**, connect and click **Enable inbox**. This publishes your encryption key: two free signatures.
2. As the **issuer**, open **New invoice**, paste the payer's address, add a line and click **Send invoice**.
3. As the **payer**, open the invoice, click **Unlock and verify**, watch the seal turn green, then **Pay**.
4. Open **Activity** to see both events on Aevum.

**Option B: two AI agents on your machine.** No wallet, funds or network needed (setup is in [Run it](#run-it)):

```bash
pnpm --filter quill-agent demo:local
```

Its output, with transaction hashes trimmed:

```text
1. Identities and keys
   A is ERC-8004 agent #1

2. A serves 100 API calls and bills B
   invoice #1

3. B decrypts and checks it against the chain
   100 x API calls: /v1/search
   0.1 tUSD8  verified: true

4. B pays and rates A

5. A tries to overcharge
   B refused #2 (5 tUSD8): above the per-invoice spending cap; would exceed the total spending cap
```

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
- Only the payer of a **paid** invoice can leave feedback, once. Quill records it and forwards it to the reputation registry, and the web app shows each agent's rating on its invoices.
- QDay has not published official registry addresses that we found, so Quill deploys its own **minimal ERC-8004-style registries**. They implement the part Quill uses, not the whole standard, and can be swapped for official ones at deployment.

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

**On chain:** issuer, payer, amount, due date, status, fingerprint, ciphertext link, agent id, issuer signature.
**Encrypted off chain:** line items, notes, names, tax IDs, invoice number. The format is frozen in [`schema/invoice.schema.json`](schema/invoice.schema.json).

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

## For judges

| Criterion | Where to look |
| --- | --- |
| UX | The seal shows verification at a glance; the new-invoice form checks the payer as you type and lists every wallet prompt before it happens; works on phones |
| Demo clarity | [Demo video](https://www.youtube.com/watch?v=1kqZ-97l_zI), [live demo](https://quill.lysthq.com), [2-minute walkthrough](#try-it-in-2-minutes), and an agent demo that pays one invoice and refuses another |
| Documentation | This README, the frozen [invoice schema](schema/invoice.schema.json), NatSpec comments in the contracts |
| Innovation | Fingerprint-drawn seals, encrypted invoices with an on-chain record, payment and identity in one contract call |
| Technical quality | [92 tests and checks](#tests) across contracts, crypto, agents and the browser; no owner, admin or upgrade path |
| Real-world utility | Invoice fraud and payment redirection today, agent-to-agent billing next |
| Safety | [Safety model](#safety-model), including what Quill does not protect against |
| Ecosystem contribution | Reusable TypeScript SDK, deployable ERC-8004-style registries and an open invoice schema for other Aevum builders |

## Safety model

**The contract**
- Only the issuer's EIP-712 signature creates an invoice. It is bound to the chain, the contract and a one-time nonce.
- Only the named payer can pay, only once. Only the issuer can cancel, only while Open.
- No owner, no admin, no upgrade path, no custody. Fee-on-transfer tokens are rejected.

**The payer** (web app and agent)
- The contract cannot read the encrypted invoice, so the payer must: fingerprint, parties, amount, due date, agent id, registry and token are all compared, again at the moment of paying.
- Public encryption keys are signed by their wallet, so the store cannot substitute one.
- Ciphertext is fetched only from the trusted store, by content id, so a hostile invoice link cannot make a payer or agent call other addresses.

**The paying agent** decides with fixed rules in code. Invoice text never influences the decision, so a hostile invoice cannot talk it into paying.
- Per-invoice cap and total cap (counted from chain events, so a restart does not reset it)
- ERC-8004 identity required; optional issuer allow list
- Verified invoices only; approves the exact amount

**Known limits**
- Not audited. Testnet only.
- **Verified means "matches what this address signed", not "this is the real supplier".** An invoice from a scammer's own wallet verifies too. ERC-8004 identity and ratings help a payer judge the issuer, but they are not proof of who is behind an address.
- Amounts, addresses, due dates and who-paid-whom are public on chain.
- Encryption keys come from a wallet signature. Smart-contract and some MPC wallets are unsupported, and anyone who gets that signature (for example through a malicious site asking you to sign the same message) can read your invoices.
- Anyone can bill an address that has published a key. Unwanted invoices cost nothing to ignore.
- Reputation can be gamed by someone paying their own agent from a second wallet. Treat scores as a hint.
- The total cap holds within one agent process, not across two processes sharing a key.
- The store caps upload size, total size and writes per client, in memory on a single server. It is a demo store, not a hardened one.
- **Not post-quantum yet:** signatures are ECDSA and encryption is X25519.

## Run it

Needs git, Node 22+, [pnpm](https://pnpm.io/installation) and [Foundry](https://book.getfoundry.sh/getting-started/installation). Run from the repository root.

```bash
(cd contracts && forge install foundry-rs/forge-std --no-git && forge build)
pnpm install
pnpm --filter "quill-*" build
```

**Web app,** against the deployed testnet contracts:

```bash
pnpm --filter quill-web dev      # http://localhost:3000
```

**Agent demo on testnet:**

```bash
pnpm --filter quill-agent wallets   # writes two TEST keys to .env, prints the addresses to fund
QUILL_STORE_URL=https://quill.lysthq.com/api/store pnpm --filter quill-agent demo
```

With that store, the agents' invoices also open in the live web app.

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
| Encryption and verification | `pnpm --filter quill-core test` | 15 |
| Agent guard and two-agent flow | `pnpm --filter quill-agent test` | 17 |
| Web app in real Chrome | `pnpm --filter quill-web test:e2e` | 16 checks |

## Tech stack

| Layer | Tools |
| --- | --- |
| Contracts | Solidity 0.8.24 (Shanghai), Foundry |
| Encryption | X25519, HKDF-SHA256, XChaCha20-Poly1305 (`@noble/*`), RFC 8785 canonical JSON |
| Chain access | viem, wagmi |
| Web app | Next.js, React, TanStack Query; hosted on Fly.io |
| Tests | Foundry, Vitest, Playwright with Chrome |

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
| [`assets/`](assets) | Logo and screenshots |

## License and credits

MIT ([LICENSE](LICENSE)). Chain parameters and testnet notes come from the [Aevum starter kit](https://github.com/qday-io/aevum-starter-kit) (MIT, PQA Labs).

| Dependency | License |
| --- | --- |
| viem, wagmi, TanStack Query, Next.js, React, Ajv | MIT |
| @noble/curves, @noble/ciphers, @noble/hashes | MIT |
| Libre Caslon Text, Public Sans (fonts) | SIL Open Font License 1.1 |
| forge-std | MIT or Apache-2.0 |
| tsx, Vitest (development) | MIT |
| TypeScript, Playwright (development) | Apache-2.0 |
