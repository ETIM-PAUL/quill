"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { createConfig, http, WagmiProvider } from "wagmi";
import { injected } from "wagmi/connectors";
import { chain, RPC_URL } from "../lib/config";
import { QuillProvider } from "../lib/quill";

const config = createConfig({ chains: [chain], connectors: [injected()], transports: { [chain.id]: http(RPC_URL) }, ssr: true });

export function Providers({ children }: { children: ReactNode }) {
  const [queries] = useState(() => new QueryClient());
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queries}>
        <QuillProvider>{children}</QuillProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
