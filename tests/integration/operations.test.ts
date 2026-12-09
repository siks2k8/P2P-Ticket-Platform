import assert from "node:assert/strict";
import { test } from "node:test";
import { posterDateToLocal } from "../../apps/web/src/lib/operations.js";
import { tradeReviewCandidates, reviewView, type ReviewTrade } from "../../apps/web/src/lib/trade-review.js";
import { encodeAdmission, readAdmission } from "../../apps/web/src/lib/admission.js";

test("poster times preserve the Korea time instant and reject invalid calendar values", () => {
  const local = posterDateToLocal("2027-01-03T19:35");
  assert.equal(new Date(local!).toISOString(), "2027-01-03T10:35:00.000Z");
  for (const time of [null, "2027-02-29T19:35", "2027-01-03T24:00", "01-03T19:35", "2027-01-03T19:35Z"]) {
    assert.equal(posterDateToLocal(time), null);
  }
});

test("review compares actual prior purchases and counts distinct resales within 24 hours", () => {
  function trade(tradeId: number, hours: number, price: string, seller: string, buyer: string): ReviewTrade {
    return { tradeId, ticketId: 7, eventId: 2, gross: price, seller, buyer, createdAt: new Date(hours * 3_600_000), txHash: `tx${tradeId}`, status: 0 };
  }
  const history = [trade(1, 0, "100", "issuer", "a"), trade(2, 1, "199", "a", "b"),
    trade(3, 2, "398", "b", "a"), trade(4, 25, "300", "a", "b"), trade(5, 27, "250", "b", "a")];
  const reviews = tradeReviewCandidates([...history, history[2]]).map(reviewView);
  assert.deepEqual(reviews.map(review => [review.tradeId, review.priorPrice, review.repeatCount]), [[4, undefined, 3], [3, "199", 0]]);
  assert.deepEqual(reviews[0].evidence.map(item => item.tradeId), [2, 3, 4]);
});

test("QR payloads are bound to their chain and contract", () => {
  const address = "0x0000000000000000000000000000000000000001";
  const admission = { eventId: 1n, ticketId: 2n, expiresAt: 1_900_000_000n, nonce: "0x00112233445566778899aabbccddeeff" } as const;
  const signature = `0x${"01".repeat(65)}` as const;
  const code = encodeAdmission(31337, address, admission, signature);
  assert.deepEqual(readAdmission(code, 31337, address), { ...admission, signature });
  assert.throws(() => readAdmission(code, 11155111, address));
  assert.throws(() => readAdmission(code, 31337, "0x0000000000000000000000000000000000000002"));
  assert.throws(() => readAdmission(`${code}:extra`, 31337, address));
});
