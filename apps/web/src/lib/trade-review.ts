export type ReviewTrade = {
  tradeId: number;
  eventId: number;
  ticketId: number;
  buyer: string;
  seller: string;
  gross: string;
  createdAt: Date;
  txHash: string;
  status: number;
};

export const REVIEW_CHECKS = {
  priceContext: "직전 구매가 대비 가격 차이와 행사·좌석 조건을 확인하세요.",
  resaleTiming: "거래별 시간 간격과 짧은 시간 안에 소유자가 얼마나 자주 바뀌었는지 확인하세요.",
  participants: "근거 거래에서 같은 지갑이 반복해서 참여했는지 확인하세요.",
  settlement: "근거 거래의 환불·정산 상태를 확인하세요.",
} as const;

export function tradeReviewCandidates(trades: ReviewTrade[]) {
  const recent = new Map<number, ReviewTrade[]>();
  const previousByTicket = new Map<number, ReviewTrade>();
  const candidates: { trade: ReviewTrade; comparison: ReviewTrade | null; repeated: ReviewTrade[] }[] = [];
  for (const trade of [...trades].sort((a, b) => a.tradeId - b.tradeId)) {
    const previous = previousByTicket.get(trade.ticketId);
    if (previous && trade.tradeId <= previous.tradeId) continue;
    previousByTicket.set(trade.ticketId, trade);
    if (!previous || previous.buyer !== trade.seller) continue;

    const priorPrice = BigInt(previous.gross);
    const comparison = priorPrice > 0n && BigInt(trade.gross) >= priorPrice * 2n ? previous : null;
    const since = trade.createdAt.getTime() - 24 * 3_600_000;
    const window = (recent.get(trade.ticketId) ?? []).filter(item => item.createdAt.getTime() >= since);
    window.push(trade);
    recent.set(trade.ticketId, window);
    if (comparison || window.length >= 3) candidates.push({ trade, comparison, repeated: window.length >= 3 ? window : [] });
  }
  return candidates.reverse();
}

export type TradeReview = ReturnType<typeof tradeReviewCandidates>[number];
export type TradeReviewView = {
  tradeId: number;
  eventId: number;
  ticketId: number;
  price: string;
  priorPrice?: string;
  repeatCount: number;
  evidence: (Omit<ReviewTrade, "createdAt"> & { createdAt: string })[];
};

export function reviewView({ trade, comparison, repeated }: TradeReview): TradeReviewView {
  const evidence = new Map<number, ReviewTrade>();
  if (comparison) evidence.set(comparison.tradeId, comparison);
  for (const item of repeated) evidence.set(item.tradeId, item);
  evidence.set(trade.tradeId, trade);
  return {
    tradeId: trade.tradeId,
    eventId: trade.eventId,
    ticketId: trade.ticketId,
    price: trade.gross,
    priorPrice: comparison?.gross,
    repeatCount: repeated.length,
    evidence: [...evidence.values()].sort((a, b) => a.tradeId - b.tradeId).map(item => ({ ...item, createdAt: item.createdAt.toISOString() })),
  };
}
