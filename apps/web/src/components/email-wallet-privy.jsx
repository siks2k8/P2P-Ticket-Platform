"use client";

import {
  getIdentityToken,
  PrivyProvider,
  useCreateWallet,
  usePrivy,
  useSendTransaction,
  useSignTypedData,
  useWallets,
} from "@privy-io/react-auth";
import { numberToHex } from "viem";
import { activeChain, browserRpc } from "@/lib/wallet";
import { EmailWalletContext } from "./email-wallet";

const chain = { ...activeChain, rpcUrls: { default: { http: [browserRpc] } } };

function EmailWalletBridge({ children }) {
  const { ready, authenticated, login, logout, getAccessToken } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { createWallet } = useCreateWallet();
  const { sendTransaction } = useSendTransaction();
  const { signTypedData } = useSignTypedData();
  const wallet = authenticated ? wallets.find(candidate => candidate.walletClientType === "privy") : undefined;
  const value = {
    ready: ready && (!authenticated || walletsReady),
    authenticated,
    address: wallet?.address,
    open: login,
    create: () => createWallet(),
    logout,
    async credentials() {
      const accessToken = await getAccessToken();
      const identityToken = await getIdentityToken();
      if (!accessToken || !identityToken) throw new Error("이메일 인증을 다시 진행해 주세요.");
      return { accessToken, identityToken };
    },
    async send({ address, chainId, to, data, value }) {
      if (wallet?.address.toLowerCase() !== address.toLowerCase() || chainId !== chain.id) {
        throw new Error("현재 지갑과 거래 네트워크를 확인해 주세요.");
      }
      await wallet.switchChain(chainId);
      const { hash } = await sendTransaction(
        { chainId, to, data, value: numberToHex(value) },
        { address, uiOptions: { showWalletUIs: true } },
      );
      return hash;
    },
    async signAdmission(address, data) {
      if (wallet?.address.toLowerCase() !== address.toLowerCase() || data.domain.chainId !== chain.id) {
        throw new Error("현재 지갑과 입장 네트워크를 확인해 주세요.");
      }
      await wallet.switchChain(chain.id);
      const { eventId, ticketId, expiresAt, nonce } = data.message;
      const { signature } = await signTypedData({
        ...data,
        message: { eventId: eventId.toString(), ticketId: ticketId.toString(), expiresAt: expiresAt.toString(), nonce },
      }, { address, uiOptions: { showWalletUIs: true } });
      return signature;
    },
  };
  return <EmailWalletContext.Provider value={value}>{children}</EmailWalletContext.Provider>;
}

export default function EmailWalletProvider({ children }) {
  return (
    <PrivyProvider appId={process.env.NEXT_PUBLIC_PRIVY_APP_ID} config={{
      loginMethods: ["email"],
      defaultChain: chain,
      supportedChains: [chain],
      embeddedWallets: { ethereum: { createOnLogin: "users-without-wallets" } },
    }}>
      <EmailWalletBridge>{children}</EmailWalletBridge>
    </PrivyProvider>
  );
}
