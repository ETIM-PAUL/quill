import type { ReactNode } from "react";
import type { Address } from "viem";
import { EXPLORER } from "../lib/config";
import { date, short, usd } from "../lib/format";

export interface SheetParty {
  address: Address;
  name?: string;
  agent?: ReactNode;
}

export interface SheetLine {
  description: string;
  quantity: string;
  unitAmount: string;
}

export type Status = "Open" | "Paid" | "Cancelled" | "Draft" | "Example";

/** An invoice as a printed sheet. `lines: null` means the details are still sealed. */
export function Sheet({
  title,
  status,
  from,
  to,
  issuedAt,
  dueDate,
  lines,
  total,
  reference,
  notes,
  footer,
}: {
  title: string;
  status: Status;
  from: SheetParty;
  to: SheetParty;
  issuedAt?: number;
  dueDate: bigint | number;
  lines: SheetLine[] | null;
  total: bigint;
  reference?: string;
  notes?: string;
  footer?: ReactNode;
}) {
  return (
    <article className="sheet" aria-label={title}>
      <header className="sheet-head">
        <div>
          <h2 className="sheet-title">{title}</h2>
          {reference && <p className="quiet">Reference {reference}</p>}
        </div>
        <span className={`stamp stamp-${status.toLowerCase()}`}>{status}</span>
      </header>

      <div className="parties">
        <Party role="From" party={from} />
        <Party role="To" party={to} />
        <dl className="dates">
          {issuedAt !== undefined && (
            <div>
              <dt>Issued</dt>
              <dd>{date(issuedAt)}</dd>
            </div>
          )}
          <div>
            <dt>Due</dt>
            <dd>{date(dueDate)}</dd>
          </div>
        </dl>
      </div>

      {lines === null ? (
        <div className="sealed-lines" aria-label="Line items are sealed">
          <span style={{ width: "72%" }} />
          <span style={{ width: "54%" }} />
          <span style={{ width: "63%" }} />
        </div>
      ) : (
        <table className="lines">
          <thead>
            <tr>
              <th scope="col">Item</th>
              <th scope="col" className="num">Qty</th>
              <th scope="col" className="num">Unit price</th>
              <th scope="col" className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td>{l.description}</td>
                <td className="num">{l.quantity}</td>
                <td className="num">{usd(BigInt(l.unitAmount), false)}</td>
                <td className="num">{usd(BigInt(l.quantity) * BigInt(l.unitAmount), false)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <p className="total">
        <span>Total</span>
        <strong>{usd(total)}</strong>
      </p>
      {notes && <p className="notes">{notes}</p>}
      {footer}
    </article>
  );
}

function Party({ role, party }: { role: string; party: SheetParty }) {
  return (
    <div className="party">
      <span className="quiet">{role}</span>
      {party.name && <strong>{party.name}</strong>}
      <a className="address" href={`${EXPLORER}/address/${party.address}`} target="_blank" rel="noreferrer" title={party.address}>
        {short(party.address)}
      </a>
      {party.agent}
    </div>
  );
}
