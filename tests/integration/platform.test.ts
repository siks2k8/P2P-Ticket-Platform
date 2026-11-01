import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import { createPublicClient, createWalletClient, http, parseEther, parseEventLogs, type Hash } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { hardhat } from "viem/chains";
import { createSiweMessage } from "viem/siwe";
import { ticketAbi } from "../../packages/shared/src/abi.js";
import type { Deployment, EventView, TicketView, TradeView } from "../../packages/shared/src/index.js";
const origin = process.env.E2E_ORIGIN ?? "http://localhost:3000";
const deployment: Deployment = JSON.parse(fs.readFileSync(".local/deployment.json", "utf8"));
const chain = createPublicClient({ chain: hardhat, transport: http("http://127.0.0.1:8545") });
const [admin, alice, bob] = [0, 1, 2].map(addressIndex => createWalletClient({ chain: hardhat, transport: http("http://127.0.0.1:8545"), account: mnemonicToAccount("test test test test test test test test test test test junk", { addressIndex }) }));
async function request(route: string, cookie = "", data?: unknown, requestOrigin = origin) {
  return fetch(`${origin}/api/${route}`, { headers: { cookie, origin: requestOrigin, ...(data !== undefined ? { "content-type": "application/json" } : {}) }, ...(data !== undefined ? { method: "POST", body: JSON.stringify(data) } : {}) });
}
const cookieFrom = (response: Response, name: string) => response.headers.getSetCookie().map(c => c.split(";")[0]).find(c => c.startsWith(`${name}=`)) ?? "";
async function prepareLogin(actor: typeof admin, overrides = {}) {
  const response = await request("auth/nonce");
  assert.equal(response.status, 200);
  const { nonce } = await response.json();
  const message = createSiweMessage({ address: actor.account.address, chainId: 31337, domain: new URL(origin).host, uri: origin, version: "1", nonce, issuedAt: new Date(), expirationTime: new Date(Date.now() + 300000), ...overrides });
  return { nonceCookie: cookieFrom(response, "ticket_nonce"), message, signature: await actor.signMessage({ message }) };
}
async function login(actor: typeof admin) {
  const signed = await prepareLogin(actor);
  const response = await request("auth/verify", signed.nonceCookie, { message: signed.message, signature: signed.signature });
  assert.equal(response.status, 200, await response.clone().text());
  assert.ok(response.headers.get("set-cookie")?.includes("HttpOnly"));
  return cookieFrom(response, "ticket_session");
}
async function write(actor: typeof admin, name: string, args: readonly unknown[] = [], value = 0n) {
  const { encodeFunctionData } = await import("viem");
  const hash = await actor.sendTransaction({ to: deployment.address, data: encodeFunctionData({ abi: ticketAbi as import("viem").Abi, functionName: name, args }), value });
  const receipt = await chain.waitForTransactionReceipt({ hash });
  assert.equal(receipt.status, "success");
  return receipt;
}
async function until<T>(read: () => Promise<T>, valid: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 80; i++) { const value = await read(); if (valid(value)) return value; await new Promise(resolve => setTimeout(resolve, 250)); }
  throw new Error("Indexer/API convergence timed out");
}
test("SIWE requires the correct wallet, nonce, domain, chain and Origin; replay is rejected", async () => {
  assert.equal((await request("me/tickets")).status, 401);
  assert.equal((await request("auth/logout", "", {}, "http://untrusted.example")).status, 403);
  const badDomain = await prepareLogin(alice, { domain: "untrusted.example" });
  assert.equal((await request("auth/verify", badDomain.nonceCookie, badDomain)).status, 401);
  const badChain = await prepareLogin(alice, { chainId: 1 });
  assert.equal((await request("auth/verify", badChain.nonceCookie, badChain)).status, 401);
  const signed = await prepareLogin(alice);
  const wrongSignature = await bob.signMessage({ message: signed.message });
  assert.equal((await request("auth/verify", signed.nonceCookie, { message: signed.message, signature: wrongSignature })).status, 401);
  const valid = await request("auth/verify", signed.nonceCookie, signed);
  assert.equal(valid.status, 200);
  assert.equal((await request("auth/verify", signed.nonceCookie, signed)).status, 401);
  const cookie = cookieFrom(valid, "ticket_session");
  assert.equal((await (await request("auth/me", cookie)).json()).address, alice.account.address.toLowerCase());
  await request("auth/logout", cookie, {});
  assert.equal((await request("me/tickets", cookie)).status, 401);
});
test("real API + chain + indexer: issue → purchase → resale → cancel → every payer refunds", async () => {
  const [adminCookie, aliceCookie, bobCookie] = await Promise.all([login(admin), login(alice), login(bob)]);
  const now = (await chain.getBlock()).timestamp;
  const create = await write(admin, "createEvent", [now + 10000n, now + 12000n, now + 15000n, now + 102000n]);
  const eventId = parseEventLogs({ abi: ticketAbi, eventName: "EventCreated", logs: create.logs })[0].args.eventId;
  const metadata = { title: "통합 검증 행사", category: "공연", location: "서울 · 로컬 검증", description: "자동 통합 시험에서 생성한 행사입니다.", posterTitle: "TEST\nLIVE", theme: "teal" };
  assert.equal((await request(`events/${eventId}/metadata`, aliceCookie, metadata)).status, 403);
  assert.equal((await request(`events/${eventId}/metadata`, adminCookie, metadata)).status, 200);
  const issued = await write(admin, "issueTicket", [eventId, parseEther("0.01")]);
  const ticketId = parseEventLogs({ abi: ticketAbi, eventName: "TicketIssued", logs: issued.logs })[0].args.ticketId;
  const listingId = parseEventLogs({ abi: ticketAbi, eventName: "ListingOpened", logs: issued.logs })[0].args.listingId;
  const readDetail = async () => { const response = await request(`events/${eventId}`); assert.equal(response.status, 200); return await response.json() as { event: EventView; tickets: TicketView[] }; };
  await until(readDetail, d => d.tickets.some(t => t.id === String(ticketId) && t.listing?.id === String(listingId)));
  const purchase = await write(alice, "buy", [listingId, parseEther("0.01")], parseEther("0.01"));
  const tradeA = parseEventLogs({ abi: ticketAbi, eventName: "Purchased", logs: purchase.logs })[0].args.tradeId;
  await until(readDetail, d => d.tickets.some(t => t.id === String(ticketId) && t.owner === alice.account.address.toLowerCase() && t.listing === null));
  const mine = await (await request("me/tickets", aliceCookie)).json();
  assert.ok(mine.tickets.some((ticket: TicketView) => ticket.id === String(ticketId)));
  const resale = await write(alice, "listForResale", [ticketId, parseEther("0.02")]);
  const resaleId = parseEventLogs({ abi: ticketAbi, eventName: "ListingOpened", logs: resale.logs })[0].args.listingId;
  await until(readDetail, d => d.tickets.some(t => t.listing?.id === String(resaleId) && t.listing.price === parseEther("0.02").toString()));
  const repurchase = await write(bob, "buy", [resaleId, parseEther("0.02")], parseEther("0.02"));
  const tradeB = parseEventLogs({ abi: ticketAbi, eventName: "Purchased", logs: repurchase.logs })[0].args.tradeId;
  await until(readDetail, d => d.tickets[0]?.owner === bob.account.address.toLowerCase());
  await write(admin, "cancelEvent", [eventId]);
  await until(readDetail, d => d.event.state === 1 && d.event.available === 0);
  await write(alice, "claimRefund", [tradeA]);
  await write(bob, "claimRefund", [tradeB]);
  for (const [cookie, id] of [[aliceCookie, String(tradeA)], [bobCookie, String(tradeB)]]) {
    await until(async () => await (await request("me/trades", cookie)).json() as { trades: TradeView[] }, d => d.trades.some(t => t.id === id && t.status === 1));
  }
  assert.equal(await chain.readContract({ address: deployment.address, abi: ticketAbi, functionName: "credits", args: [alice.account.address] }), parseEther("0.01"));
  assert.equal(await chain.readContract({ address: deployment.address, abi: ticketAbi, functionName: "credits", args: [bob.account.address] }), parseEther("0.02"));
  await write(alice, "withdraw"); await write(bob, "withdraw");
  const health = await until(async () => await (await request("health")).json(), h => h.ok);
  assert.equal(health.database, "connected");
});
