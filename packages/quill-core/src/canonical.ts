import { keccak256, stringToBytes, type Hex } from "viem";

/**
 * RFC 8785 (JCS) serialisation for the JSON that Quill invoices use. For strings, numbers,
 * booleans, null, arrays and plain objects, JSON.stringify with keys sorted by UTF-16 code
 * unit is exactly JCS. Anything else is rejected rather than silently dropped.
 */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("cannot canonicalise a non-finite number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  if (typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const o = value as Record<string, unknown>;
    const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(o[k])}`).join(",")}}`;
  }
  throw new Error(`cannot canonicalise a ${typeof value}`);
}

/** keccak256 of the UTF-8 canonical string: the on-chain `contentHash`. */
export function hashCanonical(canonical: string): Hex {
  return keccak256(stringToBytes(canonical));
}
