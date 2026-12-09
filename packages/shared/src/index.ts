export const CHAIN_ID = 31337;
export const FEE_BPS = 25n;
export const BPS_DENOMINATOR = 10_000n;
export const feeFor = (price: bigint) => price * FEE_BPS / BPS_DENOMINATOR;
export const shortAddress = (value: string) => `${value.slice(0, 6)}…${value.slice(-4)}`;
export const eventStates = ["판매 중", "행사 취소", "정산 확정"] as const;
export const tradeStates = ["대금 보관", "환불 완료", "정산 배분"] as const;
export type EventView = {
  id: string; title: string; category: string; location: string; description: string;
  posterTitle: string; theme: string; organizer: string; startsAt: string; endsAt: string;
  saleEndsAt: string; settlementAt: string; state: number; price: string; available: number;
};
export type TicketView = {
  id: string; eventId: string; owner: string; used: boolean;
  listing: null | { id: string; seller: string; price: string; primary: boolean };
};
export type TradeView = {
  id: string; ticketId: string; eventId: string; buyer: string; seller: string;
  gross: string; fee: string; status: number; txHash: string; createdAt: string;
  canRequestRefund?: boolean;
};
export type Deployment = { address: `0x${string}`; chainId: number; blockNumber: string; deployedAt: string; instanceId: string; admin: `0x${string}` };
import { defineChain } from "viem";
import { sepolia } from "viem/chains";
export const localChain = defineChain({ id: 31337, name: "Hardhat Local", nativeCurrency: { name: "Test Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: ["http://127.0.0.1:8545"] } }, testnet: true });
export function ticketChain(id?: string) {
  if (!id || id === String(localChain.id)) return localChain;
  if (id === String(sepolia.id)) return sepolia;
  throw new Error("Ticket Chain supports only Hardhat Local and Sepolia.");
}
