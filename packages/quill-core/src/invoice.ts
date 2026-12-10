import { Ajv2020 } from "ajv/dist/2020.js";
import { bytesToHex, type Address, type Hex } from "viem";
import schema from "./invoice.schema.json" with { type: "json" };

export interface LineItem {
  description: string;
  quantity: string;
  unitAmount: string;
}

/** The private payload. Mirrors schema/invoice.schema.json. */
export interface Invoice {
  version: 1;
  salt: Hex;
  chainId: 44005;
  registry: Address;
  currency: { symbol: "tUSD8"; address: Address; decimals: 6 };
  invoiceNumber?: string;
  issuer: { address: Address; name?: string; taxId?: string; agentId?: string };
  payer: { address: Address; name?: string; taxId?: string };
  amount: string;
  issuedAt: number;
  dueDate?: number;
  lineItems: LineItem[];
  notes?: string;
}

const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);

export function lineTotal(items: LineItem[]): bigint {
  return items.reduce((sum, l) => sum + BigInt(l.quantity) * BigInt(l.unitAmount), 0n);
}

/** Returns human-readable problems; an empty list means the invoice is well formed. */
export function invoiceProblems(value: unknown): string[] {
  if (!validate(value)) {
    return (validate.errors ?? []).map((e) => `${e.instancePath || "invoice"} ${e.message}`);
  }
  const inv = value as unknown as Invoice;
  return lineTotal(inv.lineItems) === BigInt(inv.amount) ? [] : ["amount does not equal the sum of the line items"];
}

export function randomSalt(): Hex {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
}
