import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { isAddress, maxUint256, type Hex } from "viem";
import { parseSiweMessage } from "viem/siwe";
import { ticketAbi } from "@ticket-chain/shared/abi";
import { localChain } from "@ticket-chain/shared";
import { db } from "@ticket-chain/database";
import { verifyEmailWallet } from "@/lib/privy-auth";
import { ApiError, body, chain, createSession, deployment, operatorRoles, origin, readEvents, readTickets, readTrades, requireOperator, requireOrigin, requireSession, session, tokenHash } from "@/lib/server";
import { explainEvidence, extractPoster, summarizeReview } from "@/lib/operations-ai";
import { readTradeTimeline, verifyPurchase } from "@/lib/ticket-evidence";
import { reviewView, tradeReviewCandidates } from "@/lib/trade-review";

export const dynamic = "force-dynamic";
const json = (value: unknown, status = 200) => NextResponse.json(value, { status, headers: { "cache-control": "no-store" } });
async function handle(request: Request, context: { params: Promise<{ path: string[] }> }) {
  try {
    const segments = (await context.params).path;
    const route = segments.join("/");
    const method = request.method;
    if (method === "POST") requireOrigin(request);
    if (method === "GET" && route === "config") return json(deployment());
    if (method === "GET" && route === "health") {
      const config = deployment();
      const [head, cursor, chainId] = await Promise.all([chain.getBlockNumber({ cacheTime: 0 }), db.syncCursor.findUnique({ where: { instanceId: config.instanceId } }), chain.getChainId()]);
      await db.$queryRaw`SELECT 1`;
      const lag = cursor ? head - cursor.block : head;
      const healthy = chainId === config.chainId && lag <= (chainId === localChain.id ? 2n : 4n);
      return json({ ok: healthy, chainId, head: head.toString(), indexedBlock: cursor?.block.toString() ?? null, lag: lag.toString(), syncedAt: cursor?.updatedAt, database: "connected" }, healthy ? 200 : 503);
    }
    if (method === "GET" && route === "events") return json({ events: await readEvents() });
    if (method === "GET" && segments[0] === "events" && segments.length === 2 && /^[1-9]\d{0,8}$/.test(segments[1])) {
      const event = (await readEvents()).find(e => e.id === segments[1]);
      if (!event) throw new ApiError(404, "행사를 찾을 수 없습니다.");
      return json({ event, tickets: await readTickets({ eventId: Number(event.id) }) });
    }
    if (segments.length === 5 && segments[0] === "events" && segments[2] === "tickets" && segments[4] === "verification") {
      const user = await requireSession();
      const [, eventId, , ticketId] = segments;
      const params = new URL(request.url).searchParams;
      const listingId = params.get("listingId") ?? "";
      const price = params.get("price") ?? "";
      if (![eventId, ticketId, listingId].every(id => /^[1-9]\d{0,8}$/.test(id)) ||
          !/^[1-9]\d{0,77}$/.test(price) || BigInt(price) > maxUint256) {
        throw new ApiError(400, "검증하려는 티켓과 판매 정보를 확인해 주세요.");
      }
      const evidence = await verifyPurchase({
        eventId: BigInt(eventId), ticketId: BigInt(ticketId), listingId: BigInt(listingId),
        expectedPrice: BigInt(price), buyer: user.address,
      });
      return json(method === "POST" ? await explainEvidence(evidence, "purchase") : evidence);
    }
    if (method === "GET" && route === "auth/nonce") {
      // Issuance is bound to a short-lived HttpOnly cookie; other origins cannot replace it via fetch.
      if (request.headers.get("sec-fetch-site") === "cross-site") throw new ApiError(403, "동일 사이트에서 로그인해 주세요.");
      const jar = await cookies();
      const oldNonce = jar.get("ticket_nonce")?.value;
      if (oldNonce) await db.loginNonce.deleteMany({ where: { nonce: oldNonce } });
      await db.loginNonce.deleteMany({ where: { expiresAt: { lt: new Date() } } });
      const nonce = randomBytes(16).toString("hex");
      const expiresAt = new Date(Date.now() + 5 * 60_000);
      await db.loginNonce.create({ data: { nonce, expiresAt } });
      jar.set("ticket_nonce", nonce, { httpOnly: true, sameSite: "strict", secure: new URL(origin()).protocol === "https:", path: "/", expires: expiresAt });
      return json({ nonce });
    }
    if (method === "POST" && route === "auth/verify") {
      const input = await body(request);
      if (typeof input.message !== "string" || typeof input.signature !== "string" || !/^0x[a-fA-F0-9]+$/.test(input.signature)) throw new ApiError(400, "서명 형식이 올바르지 않습니다.");
      let parsed;
      try { parsed = parseSiweMessage(input.message); } catch { throw new ApiError(400, "로그인 메시지를 확인해 주세요."); }
      const nonce = (await cookies()).get("ticket_nonce")?.value;
      if (!nonce || parsed.nonce !== nonce || parsed.chainId !== deployment().chainId || parsed.uri !== origin() || !parsed.address || !isAddress(parsed.address)) throw new ApiError(401, "로그인 요청이 일치하지 않습니다.");
      const record = await db.loginNonce.findUnique({ where: { nonce } });
      if (!record || record.expiresAt <= new Date()) throw new ApiError(401, "로그인 요청이 만료되었습니다.");
      const verified = await chain.verifySiweMessage({ message: input.message, signature: input.signature as Hex, domain: new URL(origin()).host, nonce, time: new Date() });
      if (!verified) throw new ApiError(401, "지갑 서명을 확인할 수 없습니다.");
      const consumed = await db.loginNonce.deleteMany({ where: { nonce, expiresAt: { gt: new Date() } } });
      if (consumed.count !== 1) throw new ApiError(401, "이미 사용한 로그인 요청입니다.");
      const address = parsed.address.toLowerCase();
      const account = await db.walletAccount.upsert({ where: { address }, create: { address }, update: {} });
      await createSession(address, account.id);
      (await cookies()).delete("ticket_nonce");
      return json({ address, loginMethod: "wallet" });
    }
    if (method === "POST" && route === "auth/email-wallet") {
      const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
      const verificationKey = process.env.PRIVY_VERIFICATION_KEY;
      if (!appId || !verificationKey) throw new ApiError(503, "이메일 로그인이 아직 준비되지 않았습니다.");
      const { accessToken, identityToken, address } = await body(request);
      if (typeof accessToken !== "string" || typeof identityToken !== "string" || typeof address !== "string") {
        throw new ApiError(400, "이메일 로그인 정보를 확인해 주세요.");
      }
      let verified;
      try {
        verified = verifyEmailWallet({ accessToken, identityToken, address }, { appId, verificationKey });
      } catch {
        throw new ApiError(401, "이메일 인증 또는 지갑 연결을 확인할 수 없습니다. 다시 로그인해 주세요.");
      }
      const account = await db.walletAccount.upsert({
        where: { privySubject: verified.subject },
        create: { privySubject: verified.subject, address: verified.address },
        update: {},
      }).catch(async error => {
        if (error?.code !== "P2002") throw error;
        const existing = await db.walletAccount.findUnique({ where: { privySubject: verified.subject } });
        if (!existing) throw new ApiError(409, "다른 계정에 연결된 지갑입니다.");
        return existing;
      });
      if (account.address !== verified.address) throw new ApiError(409, "가입할 때 만든 지갑으로 다시 연결해 주세요.");
      await createSession(account.address, account.id, "email", verified.expiresAt.getTime());
      return json({ address: account.address, loginMethod: "email" });
    }
    if (method === "GET" && route === "auth/me") {
      const current = await session();
      return json({ address: current?.address ?? null, loginMethod: current?.loginMethod ?? null });
    }
    if (method === "POST" && route === "auth/logout") {
      const jar = await cookies();
      const token = jar.get("ticket_session")?.value;
      if (token) await db.session.deleteMany({ where: { tokenHash: tokenHash(token) } });
      jar.delete("ticket_session");
      return json({ ok: true });
    }
    if (method === "GET" && route === "me/tickets") {
      const user = await requireSession();
      return json({ tickets: await readTickets({ owner: user.address }), events: await readEvents() });
    }
    if (method === "GET" && route === "me/trades") {
      const user = await requireSession();
      return json({ trades: await readTrades(user.address), events: await readEvents() });
    }
    if (segments.length === 4 && segments[0] === "me" && segments[1] === "trades" && segments[3] === "timeline" && /^[1-9]\d{0,8}$/.test(segments[2])) {
      const user = await requireSession();
      const evidence = await readTradeTimeline(BigInt(segments[2]), user.address);
      return json(method === "POST" ? await explainEvidence(evidence, "timeline") : evidence);
    }
    if (method === "GET" && route === "ops/roles") {
      return json(await operatorRoles((await requireSession()).address));
    }
    if (method === "POST" && route === "ops/poster") {
      await requireOperator("organizer");
      return json(await extractPoster(request));
    }
    if (method === "GET" && route === "ops/reviews") {
      await requireOperator("admin");
      const { instanceId } = deployment();
      const trades = await db.trade.findMany({ where: { instanceId } });
      return json({ reviews: tradeReviewCandidates(trades).slice(0, 30).map(reviewView) });
    }
    if (method === "POST" && segments.length === 4 && segments[0] === "ops" && segments[1] === "reviews" && segments[3] === "summary" && /^[1-9]\d{0,8}$/.test(segments[2])) {
      await requireOperator("admin");
      const { instanceId } = deployment();
      const tradeId = Number(segments[2]);
      const trade = await db.trade.findUnique({ where: { instanceId_tradeId: { instanceId, tradeId } } });
      if (!trade) throw new ApiError(404, "검토할 거래를 찾을 수 없습니다.");
      const history = await db.trade.findMany({ where: { instanceId, ticketId: trade.ticketId, tradeId: { lte: tradeId } } });
      const review = tradeReviewCandidates(history).find(candidate => candidate.trade.tradeId === tradeId);
      if (!review) throw new ApiError(404, "현재 검토 대상 거래가 아닙니다.");
      return json(await summarizeReview(review));
    }
    if (method === "POST" && segments[0] === "events" && segments[2] === "metadata" && segments.length === 3 && /^[1-9]\d{0,8}$/.test(segments[1])) {
      const user = await requireOperator("organizer");
      const config = deployment();
      const info = await chain.readContract({ address: config.address, abi: ticketAbi, functionName: "eventInfo", args: [BigInt(segments[1])] });
      if (info[0].toLowerCase() !== user.address) throw new ApiError(403, "이 행사의 발급자만 수정할 수 있습니다.");
      const data = await body(request);
      const fields = ["title", "category", "location", "description", "posterTitle", "theme"] as const;
      for (const name of fields) if (typeof data[name] !== "string" || (data[name] as string).length > (name === "description" ? 2000 : 120)) throw new ApiError(400, "행사 정보를 확인해 주세요.");
      if (!(data.title as string).trim() || !["orange", "teal", "blue", "pink"].includes(data.theme as string)) throw new ApiError(400, "행사명과 테마를 확인해 주세요.");
      const key = `${config.instanceId}:${segments[1]}`;
      const metadata = Object.fromEntries(fields.map(name => [name, (data[name] as string).trim()]));
      await db.chainEvent.upsert({ where: { key }, create: { key, instanceId: config.instanceId, chainEventId: Number(segments[1]), organizer: user.address, saleEndsAt: new Date(Number(info[1]) * 1000), startsAt: new Date(Number(info[2]) * 1000), endsAt: new Date(Number(info[3]) * 1000), settlementAt: new Date(Number(info[4]) * 1000), state: info[5], ...metadata }, update: metadata });
      return json({ ok: true });
    }
    throw new ApiError(404, "요청한 경로가 없습니다.");
  } catch (error) {
    if (error instanceof ApiError) return json({ error: error.message }, error.status);
    console.error(error);
    return json({ error: "연결을 확인한 뒤 다시 시도해 주세요." }, 503);
  }
}
export { handle as GET, handle as POST };
