import "server-only";
import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { createPublicClient, http } from "viem";
import { hardhat } from "viem/chains";
import { db } from "@ticket-chain/database";
import type { Deployment, EventView, TicketView, TradeView } from "@ticket-chain/shared";

export const chain = createPublicClient({ chain: hardhat, transport: http(process.env.RPC_URL ?? "http://127.0.0.1:8545") });
export function deployment(): Deployment {
  const root = process.env.TICKET_ROOT ?? path.resolve(process.cwd(), "../..");
  return JSON.parse(fs.readFileSync(path.join(root, ".local/deployment.json"), "utf8"));
}
export const origin = () => process.env.APP_ORIGIN ?? "http://localhost:3000";
export function requireOrigin(request: Request) {
  if (request.headers.get("origin") !== origin()) throw new ApiError(403, "요청 출처가 올바르지 않습니다.");
}
export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }
export async function body(request: Request): Promise<Record<string, unknown>> {
  if (!request.headers.get("content-type")?.startsWith("application/json")) throw new ApiError(415, "JSON 요청이 필요합니다.");
  const raw = await request.text();
  if (raw.length > 16384) throw new ApiError(413, "요청이 너무 큽니다.");
  try { const value = JSON.parse(raw); if (!value || Array.isArray(value) || typeof value !== "object") throw new Error(); return value; }
  catch { throw new ApiError(400, "요청 내용을 확인해 주세요."); }
}
export const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
export async function session() {
  const token = (await cookies()).get("ticket_session")?.value;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const found = await db.session.findUnique({ where: { tokenHash: tokenHash(token) } });
  return found && found.expiresAt > new Date() ? found : null;
}
export async function requireSession() {
  const found = await session();
  if (!found) throw new ApiError(401, "지갑으로 로그인해 주세요.");
  return found;
}
export async function createSession(address: string) {
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 8 * 3600_000);
  await db.session.create({ data: { tokenHash: tokenHash(token), address: address.toLowerCase(), expiresAt } });
  (await cookies()).set("ticket_session", token, { httpOnly: true, sameSite: "lax", secure: new URL(origin()).protocol === "https:", path: "/", expires: expiresAt });
}
export async function readEvents(): Promise<EventView[]> {
  const { instanceId } = deployment();
  const [events, tickets] = await Promise.all([
    db.chainEvent.findMany({ where: { instanceId }, orderBy: { chainEventId: "asc" } }),
    db.ticket.findMany({ where: { instanceId, listingId: { not: null }, used: false } }),
  ]);
  return events.map(event => {
    const available = event.state === 0 && event.saleEndsAt > new Date() ? tickets.filter(t => t.eventId === event.chainEventId) : [];
    const price = available.reduce<bigint | null>((min, t) => t.price && (min === null || BigInt(t.price) < min) ? BigInt(t.price) : min, null);
    return { id: String(event.chainEventId), title: event.title, category: event.category, location: event.location, description: event.description, posterTitle: event.posterTitle, theme: event.theme, organizer: event.organizer, startsAt: event.startsAt.toISOString(), endsAt: event.endsAt.toISOString(), saleEndsAt: event.saleEndsAt.toISOString(), settlementAt: event.settlementAt.toISOString(), state: event.state, price: price?.toString() ?? "0", available: available.length };
  });
}
export async function readTickets(where: { eventId?: number; owner?: string }): Promise<TicketView[]> {
  const { instanceId } = deployment();
  const tickets = await db.ticket.findMany({ where: { instanceId, ...where }, orderBy: { ticketId: "asc" } });
  return tickets.map(t => ({ id: String(t.ticketId), eventId: String(t.eventId), owner: t.owner, used: t.used, listing: t.listingId && t.seller && t.price ? { id: String(t.listingId), seller: t.seller, price: t.price, primary: t.primary } : null }));
}
export async function readTrades(address: string): Promise<TradeView[]> {
  const { instanceId } = deployment();
  const trades = await db.trade.findMany({ where: { instanceId, OR: [{ buyer: address }, { seller: address }] }, orderBy: { tradeId: "desc" } });
  return trades.map(t => ({ id: String(t.tradeId), eventId: String(t.eventId), ticketId: String(t.ticketId), buyer: t.buyer, seller: t.seller, gross: t.gross, fee: t.fee, status: t.status, txHash: t.txHash, createdAt: t.createdAt.toISOString() }));
}
