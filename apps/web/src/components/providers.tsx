"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { WagmiProvider, useConnect, useConnection, useDisconnect } from "wagmi";
import { getWalletClient } from "wagmi/actions";
import { createSiweMessage } from "viem/siwe";
import { createPublicClient, encodeFunctionData, http, type Abi, type Hash, type Hex } from "viem";
import { ticketAbi } from "@ticket-chain/shared/abi";
import { localChain } from "@ticket-chain/shared";
import type { Deployment } from "@ticket-chain/shared";
import EmailWalletProvider from "ticket-email-wallet-provider";
import { activeChain, browserRpc, walletConfig } from "@/lib/wallet";
import { api, friendlyError } from "@/lib/client";
import { useEmailWallet } from "./email-wallet";
import { admissionTypedData, type Admission } from "@/lib/admission";

export const publicChain = createPublicClient({ chain: activeChain, transport: http(browserRpc) });
type TxState = { phase: "idle" | "signing" | "pending" | "confirmed" | "error"; label?: string; hash?: Hash; message?: string; block?: string; synced?: boolean };
type Session = { address: string | null; loginMethod: "email" | "wallet" | null };
const signedOut: Session = { address: null, loginMethod: null };
type WalletContext = {
  address?: `0x${string}`; authenticated: boolean; config?: Deployment;
  openWallet: () => void; closeWallet: () => void; walletOpen: boolean;
  emailEnabled: boolean; emailReady: boolean; connectEmail: () => Promise<void>;
  connectors: readonly { id: string; name: string }[]; connect: (id: string) => Promise<void>;
  logout: () => Promise<void>; login: () => Promise<void>; busy: boolean; authError: string;
  tx: TxState; clearTx: () => void;
  send: (name: string, args?: readonly unknown[], value?: bigint) => Promise<Hash>;
  signAdmission: (admission: Admission) => Promise<Hex>;
};
const Wallet = createContext<WalletContext | null>(null);
export const useWallet = () => { const value = useContext(Wallet); if (!value) throw new Error("Wallet provider missing"); return value; };

function WalletSession({ children }: { children: ReactNode }) {
  const external = useConnection();
  const { connectors, mutateAsync: connectExternal } = useConnect();
  const { mutateAsync: disconnectExternal } = useDisconnect();
  const email = useEmailWallet();
  const queryClient = useQueryClient();
  const config = useQuery({ queryKey: ["config"], queryFn: () => api<Deployment>("config"), staleTime: 60000 });
  const me = useQuery({
    queryKey: ["session"],
    queryFn: () => api<Session>("auth/me"),
    retry: false,
    refetchInterval: email ? 60000 : false,
  });
  const [walletOpen, setWalletOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [tx, setTx] = useState<TxState>({ phase: "idle" });
  const authLock = useRef(false);
  const attemptedEmail = useRef<string | null>(null);

  const emailActive = !!email?.address && (!external.connector || me.data?.loginMethod === "email");
  const address = emailActive ? email.address : external.address;
  const authenticated = !!address && me.data?.address === address.toLowerCase() &&
    me.data.loginMethod === (emailActive ? "email" : "wallet") &&
    (emailActive || external.chainId === activeChain.id);
  useEffect(() => { queryClient.removeQueries({ queryKey: ["private"] }); }, [address, queryClient]);

  const withAuth = useCallback(async (action: () => Promise<void>) => {
    if (authLock.current) return;
    authLock.current = true;
    setBusy(true);
    setAuthError("");
    try {
      await action();
    } catch (error) {
      setAuthError(friendlyError(error));
      setWalletOpen(true);
    } finally {
      authLock.current = false;
      setBusy(false);
    }
  }, []);

  const finishLogin = useCallback(async (result: Session) => {
    await queryClient.cancelQueries({ queryKey: ["session"] });
    queryClient.removeQueries({ queryKey: ["private"] });
    queryClient.setQueryData(["session"], result);
    await queryClient.invalidateQueries({ queryKey: ["private"] });
    setWalletOpen(false);
  }, [queryClient]);

  const authenticateEmail = useCallback(async () => {
    if (!email?.address) return;
    attemptedEmail.current = email.address;
    const tokens = await email.credentials();
    const result = await api<Session>("auth/email-wallet", { ...tokens, address: email.address });
    attemptedEmail.current = null;
    await finishLogin(result);
  }, [email, finishLogin]);

  useEffect(() => {
    if (!email?.address) {
      attemptedEmail.current = null;
      return;
    }
    if (email.ready && me.isSuccess && !busy && !authenticated &&
        !external.connector && attemptedEmail.current !== email.address) {
      void withAuth(authenticateEmail);
    }
  }, [email, me.isSuccess, busy, authenticated, external.connector, withAuth, authenticateEmail]);

  async function clearSession() {
    await api("auth/logout", {});
    await queryClient.cancelQueries({ queryKey: ["session"] });
    queryClient.setQueryData(["session"], signedOut);
    queryClient.removeQueries({ queryKey: ["private"] });
    setTx({ phase: "idle" });
  }

  async function connectEmail() {
    await withAuth(async () => {
      if (!email?.ready) return;
      if (external.connector) {
        await clearSession();
        await disconnectExternal();
      }
      if (email.address) {
        await authenticateEmail();
      } else if (email.authenticated) {
        await email.create();
      } else {
        setWalletOpen(false);
        email.open();
      }
    });
  }

  async function authenticateWallet(selected = external.connector) {
    if (!selected) throw new Error("먼저 지갑을 연결해 주세요.");
    const client = await getWalletClient(walletConfig, { connector: selected });
    if (await client.getChainId() !== activeChain.id) throw new Error(`지갑 네트워크를 ${activeChain.name}으로 변경해 주세요.`);
    const { nonce } = await api<{ nonce: string }>("auth/nonce");
    const message = createSiweMessage({
      address: client.account.address,
      chainId: activeChain.id,
      domain: window.location.host,
      uri: window.location.origin,
      version: "1",
      nonce,
      statement: "TICKET CHAIN에 로그인합니다. 이 서명에는 가스비가 들지 않습니다.",
      issuedAt: new Date(),
      expirationTime: new Date(Date.now() + 5 * 60_000),
    });
    const signature = await client.signMessage({ message });
    await finishLogin(await api<Session>("auth/verify", { message, signature }));
  }

  async function connect(id: string) {
    await withAuth(async () => {
      const selected = connectors.find(connector => connector.id === id);
      if (!selected) throw new Error("지갑을 찾을 수 없습니다.");
      await clearSession();
      if (email?.authenticated) await email.logout();
      if (external.connector) await disconnectExternal();
      await connectExternal({ connector: selected, chainId: activeChain.id });
      await authenticateWallet(selected);
    });
  }

  async function login() {
    await withAuth(() => emailActive ? authenticateEmail() : authenticateWallet());
  }

  async function logout() {
    await withAuth(async () => {
      if (email?.address) attemptedEmail.current = email.address;
      await clearSession();
      if (email?.authenticated) await email.logout();
      if (external.connector) await disconnectExternal();
      setWalletOpen(false);
    });
  }

  async function signAdmission(admission: Admission) {
    if (!address || !config.data || !authenticated) throw new Error("티켓 소유 지갑으로 로그인해 주세요.");
    if (config.data.chainId !== activeChain.id) throw new Error("입장 네트워크 설정을 확인해 주세요.");
    const data = admissionTypedData(activeChain.id, config.data.address, admission);
    if (emailActive && email) return email.signAdmission(address, data);
    const client = await getWalletClient(walletConfig, { connector: external.connector });
    if (await client.getChainId() !== activeChain.id || client.account.address.toLowerCase() !== address.toLowerCase()) {
      throw new Error("현재 지갑과 입장 네트워크를 확인해 주세요.");
    }
    return client.signTypedData(data);
  }

  const send = useCallback(async (name: string, args: readonly unknown[] = [], value = 0n) => {
    if (!address || !config.data || !authenticated) {
      setWalletOpen(true);
      throw new Error("지갑으로 로그인해 주세요.");
    }
    setTx({ phase: "signing", label: name });
    try {
      if (config.data.chainId !== activeChain.id || await publicChain.getChainId() !== activeChain.id) {
        throw new Error("거래 네트워크와 계약 설정을 확인해 주세요.");
      }
      const to = config.data.address;
      const abi = ticketAbi as Abi;
      const data = encodeFunctionData({ abi, functionName: name, args });
      await publicChain.simulateContract({ address: to, abi, functionName: name, args, account: address, value });
      let hash: Hash;
      if (emailActive && email) {
        hash = await email.send({ address, chainId: activeChain.id, to, data, value });
      } else {
        const client = await getWalletClient(walletConfig, { connector: external.connector });
        if (await client.getChainId() !== activeChain.id || client.account.address.toLowerCase() !== address.toLowerCase()) {
          throw new Error("현재 지갑과 거래 네트워크를 확인해 주세요.");
        }
        hash = await client.sendTransaction({ to, account: client.account, chain: activeChain, data, value });
      }
      setTx({ phase: "pending", label: name, hash });
      const receipt = await publicChain.waitForTransactionReceipt({ hash, timeout: 120000, confirmations: activeChain.id === localChain.id ? 1 : 3 });
      if (receipt.status !== "success") throw new Error("거래가 실패했습니다. 소유권과 결제 상태는 변경되지 않았습니다.");
      setTx({ phase: "confirmed", label: name, hash, block: String(receipt.blockNumber), synced: false });
      let synced = false;
      for (let i = 0; i < 20; i++) {
        try {
          const health = await api<{ indexedBlock: string }>("health");
          if (BigInt(health.indexedBlock ?? "0") >= receipt.blockNumber) {
            synced = true;
            break;
          }
        } catch { /* A confirmed transaction can precede the DB update. */ }
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      setTx({ phase: "confirmed", label: name, hash, block: String(receipt.blockNumber), synced });
      await queryClient.invalidateQueries();
      return hash;
    } catch (error) {
      setTx(previous => ({ ...previous, phase: "error", message: friendlyError(error) }));
      throw error;
    }
  }, [address, config.data, authenticated, emailActive, email, external.connector, queryClient]);

  return <Wallet.Provider value={{
    address, authenticated, config: config.data, walletOpen, openWallet: () => setWalletOpen(true),
    closeWallet: () => setWalletOpen(false), emailEnabled: email !== null, emailReady: email?.ready ?? false,
    connectEmail, connectors, connect, login, logout, busy, authError, tx, send, signAdmission, clearTx: () => setTx({ phase: "idle" }),
  }}>{children}</Wallet.Provider>;
}

export function Providers({ children }: { children: ReactNode }) {
  const [query] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 2000, retry: 1, refetchOnWindowFocus: false } } }));
  return (
    <QueryClientProvider client={query}>
      <WagmiProvider config={walletConfig}>
        <EmailWalletProvider><WalletSession>{children}</WalletSession></EmailWalletProvider>
      </WagmiProvider>
    </QueryClientProvider>
  );
}
