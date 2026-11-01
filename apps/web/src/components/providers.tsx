"use client";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { WagmiProvider, useConnect, useConnection, useDisconnect } from "wagmi";
import { getWalletClient } from "wagmi/actions";
import { createSiweMessage } from "viem/siwe";
import { encodeFunctionData, type Abi, type Hash } from "viem";
import { hardhat } from "viem/chains";
import { createPublicClient, http } from "viem";
import { ticketAbi } from "@ticket-chain/shared/abi";
import type { Deployment } from "@ticket-chain/shared";
import { walletConfig } from "@/lib/wallet";
import { api, friendlyError } from "@/lib/client";

export const publicChain = createPublicClient({ chain: hardhat, transport: http("http://127.0.0.1:8545") });
type TxState = { phase: "idle" | "signing" | "pending" | "confirmed" | "error"; label?: string; hash?: Hash; message?: string; block?: string; synced?: boolean };
type WalletContext = {
  address?: `0x${string}`; authenticated: boolean; config?: Deployment;
  openWallet: () => void; closeWallet: () => void; walletOpen: boolean;
  connectors: readonly { id: string; name: string }[]; connect: (id: string) => Promise<void>;
  logout: () => Promise<void>; login: () => Promise<void>; busy: boolean; authError: string;
  tx: TxState; clearTx: () => void;
  send: (name: string, args?: readonly unknown[], value?: bigint) => Promise<Hash>;
};
const Wallet = createContext<WalletContext | null>(null);
export const useWallet = () => { const value = useContext(Wallet); if (!value) throw new Error("Wallet provider missing"); return value; };
function WalletSession({ children }: { children: ReactNode }) {
  const { address, chainId, connector } = useConnection();
  const connection = useConnect();
  const disconnect = useDisconnect();
  const queryClient = useQueryClient();
  const config = useQuery({ queryKey: ["config"], queryFn: () => api<Deployment>("config"), staleTime: 60000 });
  const me = useQuery({ queryKey: ["session"], queryFn: () => api<{ address: string | null }>("auth/me"), retry: false });
  const [walletOpen, setWalletOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [tx, setTx] = useState<TxState>({ phase: "idle" });
  const authenticated = !!address && me.data?.address === address.toLowerCase() && chainId === hardhat.id;
  useEffect(() => { queryClient.removeQueries({ queryKey: ["private"] }); }, [address, queryClient]);
  async function authenticate(selected = connector) {
    if (!selected) throw new Error("먼저 지갑을 연결해 주세요.");
    const client = await getWalletClient(walletConfig, { connector: selected });
    if (await client.getChainId() !== hardhat.id) throw new Error("지갑 네트워크를 로컬 체인(31337)으로 변경해 주세요.");
    const { nonce } = await api<{ nonce: string }>("auth/nonce");
    const message = createSiweMessage({ address: client.account.address, chainId: hardhat.id, domain: window.location.host, uri: window.location.origin, version: "1", nonce, statement: "TICKET CHAIN에 로그인합니다. 이 서명에는 가스비가 들지 않습니다.", issuedAt: new Date(), expirationTime: new Date(Date.now() + 5 * 60_000) });
    const signature = await client.signMessage({ message });
    const result = await api<{ address: string }>("auth/verify", { message, signature });
    queryClient.setQueryData(["session"], result);
    await queryClient.invalidateQueries({ queryKey: ["private"] });
    setWalletOpen(false);
  }
  async function connect(id: string) {
    setBusy(true); setAuthError("");
    try {
      const selected = connection.connectors.find(c => c.id === id);
      if (!selected) throw new Error("지갑을 찾을 수 없습니다.");
      if (connector) await disconnect.mutateAsync();
      await api("auth/logout", {});
      queryClient.setQueryData(["session"], { address: null });
      await connection.mutateAsync({ connector: selected, chainId: hardhat.id });
      await authenticate(selected);
    } catch (error) { setAuthError(friendlyError(error)); }
    finally { setBusy(false); }
  }
  async function login() { setBusy(true); setAuthError(""); try { await authenticate(); } catch (error) { setAuthError(friendlyError(error)); } finally { setBusy(false); } }
  async function logout() {
    await api("auth/logout", {}); await disconnect.mutateAsync();
    queryClient.setQueryData(["session"], { address: null });
    queryClient.removeQueries({ queryKey: ["private"] }); setWalletOpen(false); setTx({ phase: "idle" });
  }
  const send = useCallback(async (name: string, args: readonly unknown[] = [], value = 0n) => {
    if (!address || !connector || !config.data || !authenticated) { setWalletOpen(true); throw new Error("지갑으로 로그인해 주세요."); }
    setTx({ phase: "signing", label: name });
    try {
      const client = await getWalletClient(walletConfig, { connector });
      if (await client.getChainId() !== config.data.chainId) throw new Error("지갑의 네트워크가 올바르지 않습니다.");
      const data = encodeFunctionData({ abi: ticketAbi as Abi, functionName: name, args });
      await publicChain.call({ to: config.data.address, account: address, data, value });
      const hash = await client.sendTransaction({ to: config.data.address, account: client.account, chain: hardhat, data, value });
      setTx({ phase: "pending", label: name, hash });
      const receipt = await publicChain.waitForTransactionReceipt({ hash, timeout: 120000 });
      if (receipt.status !== "success") throw new Error("거래가 실패했습니다. 소유권과 결제 상태는 변경되지 않았습니다.");
      setTx({ phase: "confirmed", label: name, hash, block: String(receipt.blockNumber), synced: false });
      let synced = false;
      for (let i = 0; i < 20; i++) {
        try { const health = await api<{ indexedBlock: string }>("health"); if (BigInt(health.indexedBlock ?? "0") >= receipt.blockNumber) { synced = true; break; } } catch { /* chain confirmed; keep waiting for projection */ }
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      setTx({ phase: "confirmed", label: name, hash, block: String(receipt.blockNumber), synced });
      await queryClient.invalidateQueries();
      return hash;
    } catch (error) { setTx(previous => ({ ...previous, phase: "error", message: friendlyError(error) })); throw error; }
  }, [address, connector, config.data, authenticated, queryClient]);
  return <Wallet.Provider value={{ address, authenticated, config: config.data, walletOpen, openWallet: () => setWalletOpen(true), closeWallet: () => setWalletOpen(false), connectors: connection.connectors, connect, login, logout, busy, authError, tx, send, clearTx: () => setTx({ phase: "idle" }) }}>{children}</Wallet.Provider>;
}
export function Providers({ children }: { children: ReactNode }) {
  const [query] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 2000, retry: 1, refetchOnWindowFocus: false } } }));
  return <WagmiProvider config={walletConfig}><QueryClientProvider client={query}><WalletSession>{children}</WalletSession></QueryClientProvider></WagmiProvider>;
}
