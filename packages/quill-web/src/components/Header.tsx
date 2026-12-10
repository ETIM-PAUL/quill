"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useAccount, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { chain } from "../lib/config";
import { errorText, short } from "../lib/format";
import { useQuill } from "../lib/quill";

const links = [
  ["/", "Invoices"],
  ["/new", "New invoice"],
  ["/activity", "Activity"],
] as const;

export function Header() {
  const path = usePathname();
  const { address, chainId } = useAccount();
  const { connect, connectors, error: connectError } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, error: switchError } = useSwitchChain();
  const { ready, key, unlock } = useQuill();
  const [error, setError] = useState("");

  return (
    <header>
      <div className="bar">
        <Link href="/" className="brand">Quill</Link>
        <nav>
          {links.map(([href, label]) => (
            <Link key={href} href={href} aria-current={path === href ? "page" : undefined}>{label}</Link>
          ))}
        </nav>
        <div className="wallet">
          {ready && !key && (
            <button onClick={() => { setError(""); unlock().catch((e) => setError(errorText(e))); }}>Enable inbox</button>
          )}
          {ready && key && <span className="pill ok">Inbox enabled</span>}
          {address && chainId !== chain.id && <button onClick={() => switchChain({ chainId: chain.id })}>Switch to Aevum</button>}
          {address ? (
            <button className="quiet" onClick={() => disconnect()} title="Disconnect">{short(address)}</button>
          ) : (
            <button className="primary" onClick={() => connectors[0] && connect({ connector: connectors[0] })}>Connect wallet</button>
          )}
        </div>
      </div>
      {(error || connectError || switchError) && <p className="error bar">{error || errorText(connectError ?? switchError)}</p>}
    </header>
  );
}
