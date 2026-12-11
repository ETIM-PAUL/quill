"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { chain } from "../lib/config";
import { errorText, short } from "../lib/format";
import { useQuill } from "../lib/quill";
import { Mark } from "./Mark";

const links = [
  ["/", "Invoices"],
  ["/new", "New invoice"],
  ["/activity", "Activity"],
] as const;

export function Header() {
  const path = usePathname();
  const { address } = useAccount();
  const { connect, connectors, error: connectError, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, error: switchError } = useSwitchChain();
  const { wrongNetwork, inbox } = useQuill();
  const problem = connectError ?? switchError;

  return (
    <>
      <header className="site-header">
        <div className="inner">
          <Link href="/" className="brand" aria-label="Quill home">
            <Mark />
            Quill
          </Link>
          <nav className="site-nav" aria-label="Main">
            {links.map(([href, label]) => (
              <Link key={href} href={href} aria-current={path === href ? "page" : undefined}>
                {label}
              </Link>
            ))}
          </nav>
          <div className="account">
            {address && inbox !== "unknown" && (
              <Link href="/" className="inbox-state" data-state={inbox}>
                {inbox === "on" ? "Inbox enabled" : "Inbox off"}
              </Link>
            )}
            {address ? (
              <button className="compact address-chip" onClick={() => disconnect()} title={`${address}. Click to disconnect.`}>
                {short(address)}
              </button>
            ) : (
              <button
                className="primary compact"
                disabled={isPending}
                onClick={() => connectors[0] && connect({ connector: connectors[0] })}
              >
                Connect wallet
              </button>
            )}
          </div>
        </div>
      </header>
      {wrongNetwork && (
        <div className="banner" role="status">
          <div className="inner">
            <p>Your wallet is on another network. Quill runs on QDay Aevum testnet.</p>
            <button className="compact" onClick={() => switchChain({ chainId: chain.id })}>
              Switch to Aevum
            </button>
          </div>
        </div>
      )}
      {problem && (
        <div className="banner" role="alert">
          <div className="inner">
            <p>{/No injected|not found|Provider not found/i.test(problem.message) ? "No wallet found. Install MetaMask or another browser wallet, then reload." : errorText(problem)}</p>
          </div>
        </div>
      )}
    </>
  );
}
