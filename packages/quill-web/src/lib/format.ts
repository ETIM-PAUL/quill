import { formatUnits, parseUnits } from "viem";

export const usd = (units: bigint) => `${formatUnits(units, 6)} tUSD8`;
export const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;
export const date = (seconds: bigint | number) =>
  Number(seconds) === 0 ? "—" : new Date(Number(seconds) * 1000).toLocaleDateString(undefined, { dateStyle: "medium" });

/** "2.5" -> 2500000n. Rejects anything tUSD8 cannot represent instead of rounding it. */
export function parseUsd(text: string): bigint {
  const value = text.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(value)) throw new Error(`"${text}" is not an amount (up to 6 decimals)`);
  return parseUnits(value, 6);
}

export function errorText(error: unknown): string {
  const e = error as { shortMessage?: string; message?: string };
  return e?.shortMessage ?? e?.message ?? String(error);
}
