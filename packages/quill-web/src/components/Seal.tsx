import { useMemo } from "react";

/**
 * A guilloche rosette drawn from a 32-byte hash, like the anti-forgery engraving on cheques.
 * The same hash always draws the same seal, so a payer can see at a glance that the invoice
 * they decrypted has the fingerprint recorded on chain.
 */
function hashBytes(hash: string): number[] {
  const hex = hash.replace(/^0x/, "").padEnd(64, "0");
  return Array.from({ length: 32 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16) || 0);
}

type Detail = "full" | "mini";

const RINGS: Record<Detail, { radius: number; amplitude: number; strands: number }[]> = {
  full: [
    { radius: 43.5, amplitude: 4.2, strands: 14 },
    { radius: 30, amplitude: 3.6, strands: 11 },
    { radius: 16.5, amplitude: 3, strands: 8 },
  ],
  mini: [{ radius: 38, amplitude: 8, strands: 4 }],
};

function rings(hash: string, detail: Detail): string[] {
  const b = hashBytes(hash);
  const points = detail === "full" ? 220 : 64;
  return RINGS[detail].map((ring, j) => {
    const lobes = 5 + (b[j * 5]! % 14);
    const harmonic = lobes * 2 + 1 + (b[j * 5 + 1]! % 5);
    const phase = (b[j * 5 + 2]! / 255) * Math.PI * 2;
    const mix = 0.25 + (b[j * 5 + 3]! / 255) * 0.5;
    const twist = 0.5 + b[j * 5 + 4]! / 255;
    let d = "";
    for (let s = 0; s < ring.strands; s++) {
      const offset = (s / ring.strands) * ((2 * Math.PI) / lobes) * twist;
      for (let k = 0; k <= points; k++) {
        const t = (k / points) * 2 * Math.PI;
        const r =
          ring.radius +
          ring.amplitude * ((1 - mix) * Math.sin(lobes * t + phase + offset) + mix * Math.sin(harmonic * t - offset * 2));
        d += `${k ? "L" : "M"}${(50 + r * Math.cos(t)).toFixed(2)} ${(50 + r * Math.sin(t)).toFixed(2)}`;
      }
      d += "Z";
    }
    return d;
  });
}

export type SealState = "idle" | "ok" | "bad";

export function Seal({
  hash,
  size = 160,
  state = "idle",
  detail = "full",
  draw = false,
  label,
}: {
  hash: string;
  size?: number;
  state?: SealState;
  detail?: Detail;
  /** Draw the engraving once, e.g. when a check succeeds. */
  draw?: boolean;
  label?: string;
}) {
  const paths = useMemo(() => rings(hash, detail), [hash, detail]);
  return (
    <svg
      className={`seal seal-${state} seal-${detail}${draw ? " seal-draw" : ""}`}
      viewBox="0 0 100 100"
      width={size}
      height={size}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {detail === "full" && <circle cx="50" cy="50" r="49.2" fill="none" />}
      {paths.map((d, i) => (
        <path key={i} d={d} fill="none" pathLength={1} style={{ animationDelay: `${i * 220}ms` }} />
      ))}
      <circle cx="50" cy="50" r={detail === "full" ? 2.2 : 5} className="seal-pip" />
    </svg>
  );
}
