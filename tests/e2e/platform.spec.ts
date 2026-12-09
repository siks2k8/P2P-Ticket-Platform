import { test, expect } from "@playwright/test";
import { createPublicClient, createWalletClient, http, parseEther, parseEventLogs } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { hardhat } from "viem/chains";
import { ticketAbi } from "../../packages/shared/src/abi.js";
import type { Deployment } from "../../packages/shared/src/index.js";

test("event discovery filters and mobile layout", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "검증 가능한 티켓을 찾아보세요" })).toBeVisible();
  await page.getByRole("button", { name: "전시", exact: true }).click();
  await expect(page.getByRole("link", { name: "블록체인 밋업 상세 보기" })).toBeVisible();
  await expect(page.getByRole("link", { name: "인디 나이트 2026 상세 보기" })).toHaveCount(0);
  await page.getByRole("button", { name: "전체", exact: true }).click();
  await page.getByLabel("행사 검색", { exact: true }).fill("존재하지 않는 행사");
  await page.getByRole("button", { name: "검색", exact: true }).click();
  await expect(page.getByRole("heading", { name: "검색 결과가 없습니다" })).toBeVisible();
  await page.getByLabel("행사 검색", { exact: true }).fill("");
  await page.getByRole("button", { name: "검색", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.getByRole("button", { name: "지갑 연결", exact: true })).toBeVisible();
});

test("wallet login → purchase → owned ticket → free resale → cancel listing", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "지갑 연결", exact: true }).click();
  await page.getByRole("button", { name: "구매자 A 공개된 테스트 계정 · 실제 자산 사용 금지", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page.getByRole("link", { name: "인디 나이트 2026 상세 보기" }).click();
  await page.getByRole("link", { name: "구매 내용 확인", exact: true }).click();
  const verification = page.getByRole("region", { name: "구매 전 티켓 검증" });
  await expect(verification.getByText("현재 거래 가능", { exact: true })).toBeVisible();
  await expect(verification.getByText("판매자 소유권", { exact: true })).toBeVisible();
  await expect(verification.getByText("미사용", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "지갑에서 서명하고 구매", exact: true })).toBeDisabled();
  await page.getByLabel("가격, 대금 보관, 취소·정산 정책을 확인했습니다.").check();
  await page.getByRole("button", { name: "지갑에서 서명하고 구매", exact: true }).click();
  await expect(page.getByRole("heading", { name: "티켓이 내 지갑으로 도착했습니다" })).toBeVisible();
  await page.getByRole("link", { name: "내 티켓 확인", exact: true }).click();
  const row = page.locator(".ticket-row").filter({ has: page.getByRole("heading", { name: "인디 나이트 2026", exact: true }) }).first();
  await row.getByRole("button", { name: "재판매", exact: true }).click();
  await page.getByLabel("재판매 가격 · 테스트 ETH", { exact: true }).fill("0.02");
  await expect(page.getByText("0.01995 ETH", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "재판매 등록 서명", exact: true }).click();
  await expect(row.getByRole("button", { name: "등록 취소", exact: true })).toBeVisible();
  await row.getByRole("button", { name: "등록 취소", exact: true }).click();
  await expect(row.getByRole("button", { name: "재판매", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "거래 내역", exact: true }).click();
  const trade = page.locator(".transaction-card").filter({ hasText: "인디 나이트 2026" }).first();
  await expect(trade).toContainText("대금 보관");
  await trade.getByRole("button", { name: "거래 타임라인", exact: true }).click();
  await expect(trade.getByText("이 거래의 구매자 보유", { exact: true })).toBeVisible();
  await expect(trade.getByText("미사용", { exact: true })).toBeVisible();
});

test("poster import fills blank fields and keeps the form editable", async ({ page }) => {
  await page.route("**/api/ops/poster", async route => {
    expect(route.request().headers()["content-type"]).toBe("image/png");
    await route.fulfill({ json: {
      title: "테스트 포스터 공연", location: "서울 테스트홀", startsAtKst: "2027-01-15T19:30",
      evidence: { title: "테스트 포스터 공연", location: "서울 테스트홀", startsAt: "2027.01.15 19:30 공연 시작" },
    } });
  });
  await page.goto("/admin");
  await page.getByRole("button", { name: "지갑 연결", exact: true }).click();
  await page.getByRole("button", { name: "발급자 · 관리자 공개된 테스트 계정 · 실제 자산 사용 금지", exact: true }).click();
  await expect(page.getByRole("heading", { name: "새 행사 등록" })).toBeVisible();
  await page.getByLabel("포스터에서 가져오기").setInputFiles({ name: "poster.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aTYQAAAAASUVORK5CYII=", "base64") });
  await page.getByRole("button", { name: "포스터 읽기", exact: true }).click();
  await expect(page.getByLabel("행사명", { exact: true })).toHaveValue("테스트 포스터 공연");
  await expect(page.getByLabel("장소", { exact: true })).toHaveValue("서울 테스트홀");
  await expect(page.getByLabel("종료 시각 · 기기 현지 시간")).toBeEmpty();
  await expect(page.getByText("2027.01.15 19:30 공연 시작", { exact: false })).toBeVisible();
  await page.getByLabel("행사명", { exact: true }).fill("관리자가 수정한 제목");
  await expect(page.getByLabel("행사명", { exact: true })).toHaveValue("관리자가 수정한 제목");
});

test("owned-ticket QR image is read by the inspector and confirmed on chain", async ({ page, browser }) => {
  test.skip(!process.env.E2E_RPC_URL, "Set an isolated Hardhat E2E_RPC_URL for the test clock.");
  const transport = http(process.env.E2E_RPC_URL);
  const chain = createPublicClient({ chain: hardhat, transport });
  expect(await chain.getChainId()).toBe(hardhat.id);
  const config = await page.request.get("/api/config");
  const { address } = await config.json() as Deployment;
  const admin = createWalletClient({ chain: hardhat, transport, account: mnemonicToAccount("test test test test test test test test test test test junk") });
  const alice = createWalletClient({ chain: hardhat, transport, account: mnemonicToAccount("test test test test test test test test test test test junk", { addressIndex: 1 }) });
  const now = (await chain.getBlock()).timestamp;
  const start = now + 900n;
  const price = parseEther("0.01");
  const eventTx = await admin.writeContract({ abi: ticketAbi, address, functionName: "createEvent", args: [now + 800n, start, start + 3600n, start + 100000n] });
  const { eventId } = parseEventLogs({ abi: ticketAbi, eventName: "EventCreated", logs: (await chain.waitForTransactionReceipt({ hash: eventTx })).logs })[0].args;
  const issuance = await admin.writeContract({ abi: ticketAbi, address, functionName: "issueTicket", args: [eventId, price] });
  const { ticketId, listingId } = parseEventLogs({ abi: ticketAbi, eventName: "ListingOpened", logs: (await chain.waitForTransactionReceipt({ hash: issuance })).logs })[0].args;
  await chain.waitForTransactionReceipt({ hash: await alice.writeContract({ abi: ticketAbi, address, functionName: "buy", args: [listingId, price], value: price }) });
  await chain.waitForTransactionReceipt({ hash: await admin.writeContract({ abi: ticketAbi, address, functionName: "setInspector", args: [eventId, admin.account.address, true] }) });
  await chain.request({ method: "evm_setNextBlockTimestamp" as never, params: [Number(start)] as never });
  await chain.request({ method: "evm_mine" as never });

  await page.goto("/tickets");
  await page.getByRole("button", { name: "지갑 연결", exact: true }).click();
  await page.getByRole("button", { name: "구매자 A 공개된 테스트 계정 · 실제 자산 사용 금지", exact: true }).click();
  const owned = page.locator(".ticket-row").filter({ hasText: `자유석 · #${String(ticketId).padStart(4, "0")}` });
  await owned.getByRole("button", { name: "입장 QR", exact: true }).click();
  await owned.getByRole("button", { name: "입장 QR 만들기", exact: true }).click();
  const qr = page.getByRole("img", { name: `티켓 ${ticketId} 입장 QR` });
  await expect(qr).toBeVisible();
  const data = (await qr.getAttribute("src"))!.split(",")[1];
  const inspector = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await inspector.goto(new URL("/check-in", page.url()).href);
    await inspector.getByRole("button", { name: "지갑 연결", exact: true }).click();
    await inspector.getByRole("button", { name: "발급자 · 관리자 공개된 테스트 계정 · 실제 자산 사용 금지", exact: true }).click();
    await inspector.getByLabel("검표할 행사").selectOption(String(eventId));
    await inspector.getByLabel("QR 사진으로 읽기").setInputFiles({ name: "admission.png", mimeType: "image/png", buffer: Buffer.from(data, "base64") });
    await inspector.getByRole("button", { name: "입장 처리 서명", exact: true }).click();
    await expect(inspector.getByText(`입장 완료 · 티켓 #${ticketId}`, { exact: true })).toBeVisible();
    await page.bringToFront();
    await expect(owned.getByText("입장 완료", { exact: true })).toBeVisible();
  } finally { await inspector.close(); }
});
