import { formatUnits, parseUnits } from "viem";

/** 2500000n -> "2.50 tUSD8". Always at least two decimals, like money on paper. */
export function usd(units: bigint, unit = true): string {
  const [whole = "0", fraction = ""] = formatUnits(units, 6).split(".");
  const cents = fraction.padEnd(2, "0");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${grouped}.${cents}${unit ? " tUSD8" : ""}`;
}

export const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

/** Fixed locale, so the server and browser render the same text. */
export const date = (seconds: bigint | number) =>
  Number(seconds) === 0
    ? "No due date"
    : new Date(Number(seconds) * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function ago(seconds: number, now = Date.now() / 1000): string {
  const diff = Math.round(seconds - now);
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [["second", 60], ["minute", 60], ["hour", 24], ["day", 30]];
  let value = diff;
  for (const [unit, size] of steps) {
    if (Math.abs(value) < size) return rtf.format(value, unit);
    value = Math.round(value / size);
  }
  return date(seconds);
}

/** "2.5" -> 2500000n. Rejects anything tUSD8 cannot represent instead of rounding it. */
export function parseUsd(text: string): bigint {
  const value = text.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(value)) throw new Error(`"${text}" is not an amount (up to 6 decimals)`);
  return parseUnits(value, 6);
}

export function errorText(error: unknown): string {
  const e = error as { shortMessage?: string; message?: string };
  const text = e?.shortMessage ?? e?.message ?? String(error);
  if (/user rejected|denied/i.test(text)) return "You declined the request in your wallet. Nothing was sent.";
  return text;
}
