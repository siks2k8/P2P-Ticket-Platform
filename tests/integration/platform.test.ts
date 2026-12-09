import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import { createPublicClient, createWalletClient, http, parseEther, parseEventLogs } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { hardhat } from "viem/chains";
import { createSiweMessage } from "viem/siwe";
import { admissionTypedData } from "../../apps/web/src/lib/admission.js";
import type { TradeReviewView } from "../../apps/web/src/lib/trade-review.js";
import type { EvidenceSnapshot, PurchaseVerification } from "../../apps/web/src/lib/evidence.js";
import { ticketAbi } from "../../packages/shared/src/abi.js";
import type { Deployment, EventView, TicketView, TradeView } from "../../packages/shared/src/index.js";
const origin = process.env.E2E_ORIGIN ?? "http://localhost:3000";
const deployment: Deployment = JSON.parse(fs.readFileSync(process.env.TICKET_DEPLOYMENT_FILE ?? ".local/deployment.json", "utf8"));
const rpc = process.env.E2E_RPC_URL ?? "http://127.0.0.1:8545";
const chain = createPublicClient({ chain: hardhat, transport: http(rpc) });
const [admin, alice, bob] = [0, 1, 2].map(addressIndex => createWalletClient({ chain: hardhat, transport: http(rpc), account: mnemonicToAccount("test test test test test test test test test test test junk", { addressIndex }) }));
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
  const verification = (amount = "10000000000000000") => `events/${eventId}/tickets/${ticketId}/verification?listingId=${listingId}&price=${amount}`;
  const verify = async (url: string, cookie: string) => {
    const result = await request(url, cookie);
    assert.equal(result.status, 200, await result.clone().text());
    return await result.json() as PurchaseVerification;
  };
  assert.equal((await request(verification())).status, 401);
  assert.equal((await verify(verification(), aliceCookie)).available, true);
  assert.equal((await verify(verification(), adminCookie)).available, false);
  const stalePrice = await verify(verification("20000000000000000"), aliceCookie);
  assert.equal(stalePrice.available, false);
  assert.equal(stalePrice.items.find(item => item.id === "listing")?.value, "가격 변경");
  const purchase = await write(alice, "buy", [listingId, parseEther("0.01")], parseEther("0.01"));
  const tradeA = parseEventLogs({ abi: ticketAbi, eventName: "Purchased", logs: purchase.logs })[0].args.tradeId;
  const firstTimeline = `me/trades/${tradeA}/timeline`;
  assert.equal((await request(firstTimeline)).status, 401);
  assert.equal((await request(firstTimeline, bobCookie)).status, 404);
  assert.equal((await request(firstTimeline, bobCookie, {})).status, 404);
  assert.equal((await verify(verification(), bobCookie)).available, false);
  await until(readDetail, d => d.tickets.some(t => t.id === String(ticketId) && t.owner === alice.account.address.toLowerCase() && t.listing === null));
  const mine = await (await request("me/tickets", aliceCookie)).json();
  assert.ok(mine.tickets.some((ticket: TicketView) => ticket.id === String(ticketId)));
  const resale = await write(alice, "listForResale", [ticketId, parseEther("0.02")]);
  const resaleId = parseEventLogs({ abi: ticketAbi, eventName: "ListingOpened", logs: resale.logs })[0].args.listingId;
  await until(readDetail, d => d.tickets.some(t => t.listing?.id === String(resaleId) && t.listing.price === parseEther("0.02").toString()));
  const repurchase = await write(bob, "buy", [resaleId, parseEther("0.02")], parseEther("0.02"));
  const tradeB = parseEventLogs({ abi: ticketAbi, eventName: "Purchased", logs: repurchase.logs })[0].args.tradeId;
  const aliceHistory = await (await request(firstTimeline, aliceCookie)).json() as EvidenceSnapshot;
  assert.equal(aliceHistory.items.find(item => item.id === "ownership")?.value, "이후 소유권 변경");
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
test("chain reorganization removes orphan ownership and events from DB projections", async () => {
  const snapshot = await chain.request({ method: "evm_snapshot" as never });
  const now = (await chain.getBlock()).timestamp;
  const created = await write(admin, "createEvent", [now + 10000n, now + 12000n, now + 15000n, now + 102000n]);
  const eventId = parseEventLogs({ abi: ticketAbi, eventName: "EventCreated", logs: created.logs })[0].args.eventId;
  const issue = await write(admin, "issueTicket", [eventId, 400n]);
  const listingId = parseEventLogs({ abi: ticketAbi, eventName: "ListingOpened", logs: issue.logs })[0].args.listingId;
  await write(alice, "buy", [listingId, 400n], 400n);
  const readEvents = async () => await (await request("events")).json() as { events: EventView[] };
  await until(readEvents, d => d.events.some(e => e.id === String(eventId)));
  await until(async () => await (await request("health")).json(), h => h.ok && h.indexedBlock === h.head);
  assert.equal(await chain.request({ method: "evm_revert" as never, params: [snapshot] as never }), true);
  await chain.request({ method: "evm_mine" as never });
  await until(readEvents, d => !d.events.some(e => e.id === String(eventId)));
  const aliceCookie = await login(alice);
  const mine = await (await request("me/tickets", aliceCookie)).json();
  assert.ok(!mine.tickets.some((ticket: TicketView) => ticket.eventId === String(eventId)));
});

test("operator access, refund projection, and QR check-in persist through the API", async () => {
  const [adminCookie, aliceCookie] = await Promise.all([login(admin), login(alice)]);
  assert.deepEqual(await (await request("ops/roles", adminCookie)).json(), { admin: true, organizer: true });
  assert.equal((await request("ops/reviews", aliceCookie)).status, 403);
  assert.equal((await request("ops/poster", aliceCookie, {})).status, 403);
  assert.equal((await request("ops/poster", adminCookie, {})).status, 415);
  const reviews = await (await request("ops/reviews", adminCookie)).json() as { reviews: TradeReviewView[] };
  assert.ok(reviews.reviews.some(review => review.priorPrice === parseEther("0.01").toString() && review.price === parseEther("0.02").toString()));

  const now = (await chain.getBlock()).timestamp;
  const startsAt = now + 1_200n;
  const created = await write(admin, "createEvent", [now + 900n, startsAt, now + 1_500n, now + 100_000n]);
  const eventId = parseEventLogs({ abi: ticketAbi, eventName: "EventCreated", logs: created.logs })[0].args.eventId;
  await write(admin, "setInspector", [eventId, admin.account.address, true]);
  const price = parseEther("0.01");
  async function purchase() {
    const issued = await write(admin, "issueTicket", [eventId, price]);
    const { ticketId, listingId } = parseEventLogs({ abi: ticketAbi, eventName: "ListingOpened", logs: issued.logs })[0].args;
    const bought = await write(alice, "buy", [listingId, price], price);
    const { tradeId } = parseEventLogs({ abi: ticketAbi, eventName: "Purchased", logs: bought.logs })[0].args;
    return { ticketId, tradeId };
  }
  const refund = await purchase();
  const checkIn = await purchase();
  const myTrades = async () => (await (await request("me/trades", aliceCookie)).json()).trades as TradeView[];
  await until(myTrades, trades => trades.some(trade => trade.id === String(refund.tradeId) && trade.canRequestRefund));
  await write(alice, "refundPurchase", [refund.tradeId]);
  await until(myTrades, trades => trades.some(trade => trade.id === String(refund.tradeId) && trade.status === 1 && !trade.canRequestRefund));
  const refundTimeline = await request(`me/trades/${refund.tradeId}/timeline`, aliceCookie);
  assert.equal(refundTimeline.status, 200, await refundTimeline.clone().text());
  const refundEvidence = await refundTimeline.json() as EvidenceSnapshot;
  assert.equal(refundEvidence.items.find(item => item.id === "ownership")?.value, "티켓 무효");
  assert.match(refundEvidence.items.find(item => item.id === "payment")?.value ?? "", /환불금 배분 완료/);

  await chain.request({ method: "evm_setNextBlockTimestamp" as never, params: [Number(startsAt)] as never });
  await chain.request({ method: "evm_mine" as never });
  const expiresAt = startsAt + 120n;
  const nonce = "0x00112233445566778899aabbccddeeff" as const;
  const signature = await alice.signTypedData(admissionTypedData(deployment.chainId, deployment.address, { eventId, ticketId: checkIn.ticketId, expiresAt, nonce }));
  await write(admin, "useTicket", [eventId, checkIn.ticketId, expiresAt, nonce, signature]);
  const entryTimeline = await request(`me/trades/${checkIn.tradeId}/timeline`, aliceCookie);
  assert.equal(entryTimeline.status, 200, await entryTimeline.clone().text());
  const entryEvidence = await entryTimeline.json() as EvidenceSnapshot;
  assert.equal(entryEvidence.items.find(item => item.id === "admission")?.value, "입장 완료");
  const myTickets = async () => (await (await request("me/tickets", aliceCookie)).json()).tickets as TicketView[];
  const list = await until(myTickets, tickets => tickets.some(ticket => ticket.id === String(checkIn.ticketId) && ticket.used));
  assert.ok(!list.some(ticket => ticket.id === String(refund.ticketId)));
});
