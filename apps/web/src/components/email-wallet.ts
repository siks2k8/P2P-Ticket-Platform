"use client";
import { createContext, useContext } from "react";
import type { Address, Hash, Hex } from "viem";
import type { admissionTypedData } from "@/lib/admission";

export const EmailWalletContext = createContext<{
  ready: boolean;
  authenticated: boolean;
  address?: Address;
  open: () => void;
  create: () => Promise<unknown>;
  logout: () => Promise<void>;
  credentials: () => Promise<{ accessToken: string; identityToken: string }>;
  signAdmission: (address: Address, data: ReturnType<typeof admissionTypedData>) => Promise<Hex>;
  send: (transaction: { address: Address; chainId: number; to: Address; data: Hex; value: bigint }) => Promise<Hash>;
} | null>(null);

export const useEmailWallet = () => useContext(EmailWalletContext);
