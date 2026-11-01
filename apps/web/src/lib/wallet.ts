"use client";
import { createConfig, createConnector, http } from "wagmi";
import { injected } from "wagmi/connectors/injected";
import { createWalletClient, type Address } from "viem";
import { hardhat } from "viem/chains";
import { mnemonicToAccount } from "viem/accounts";

const rpc = "http://127.0.0.1:8545";
function localWallet(index: number, name: string) {
  return createConnector(config => {
    let connected = false;
    const assertLocal = () => {
      if (process.env.NEXT_PUBLIC_ENABLE_LOCAL_WALLET !== "true" || typeof window === "undefined" || !["localhost", "127.0.0.1"].includes(window.location.hostname)) throw new Error("개발용 지갑은 로컬 환경에서만 사용할 수 있습니다.");
    };
    const account = () => mnemonicToAccount("test test test test test test test test test test test junk", { addressIndex: index });
    return {
      id: `local-${index}`, name, type: "local-development",
      async connect({ withCapabilities } = {}) {
        assertLocal(); connected = true;
        const address = account().address;
        return { accounts: (withCapabilities ? [{ address, capabilities: {} }] : [address]) as never, chainId: hardhat.id };
      },
      async disconnect() { connected = false; },
      async getAccounts() { assertLocal(); return connected ? [account().address] : []; },
      async getChainId() { return hardhat.id; },
      async getProvider() { assertLocal(); return { request: async () => { throw new Error("Use the local wallet client"); } }; },
      async getClient() { assertLocal(); return createWalletClient({ account: account(), chain: hardhat, transport: http(rpc) }); },
      async isAuthorized() { return connected; },
      async switchChain({ chainId }) { if (chainId !== hardhat.id) throw new Error("로컬 체인만 지원합니다."); return hardhat; },
      onAccountsChanged(accounts: string[]) { config.emitter.emit("change", { accounts: accounts as Address[] }); },
      onChainChanged(chainId: string) { config.emitter.emit("change", { chainId: Number(chainId) }); },
      onDisconnect() { connected = false; config.emitter.emit("disconnect"); },
    };
  });
}
export const walletConfig = createConfig({
  chains: [hardhat], transports: { [hardhat.id]: http(rpc) }, ssr: true,
  connectors: [injected(), ...(process.env.NEXT_PUBLIC_ENABLE_LOCAL_WALLET === "true" ? [localWallet(1, "구매자 A"), localWallet(2, "구매자 B"), localWallet(0, "발급자 · 관리자")] : [])],
});
