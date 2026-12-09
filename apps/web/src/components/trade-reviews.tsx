"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { shortAddress, tradeStates } from "@ticket-chain/shared";
import { api, dateLabel, eth, friendlyError } from "@/lib/client";
import type { TradeReviewView } from "@/lib/trade-review";
import { useWallet } from "./providers";
import { Badge, Empty, ErrorBox, Loading, PageTitle, WalletRequired } from "./ui";
import type { OperatorRoles } from "@/lib/operations";

function ReviewItem({ review }: { review: TradeReviewView }) {
  const [summary, setSummary] = useState<{ summary: string | null; checks: string[]; evidenceIds: number[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function summarize() {
    setBusy(true);
    setError("");
    try { setSummary(await api(`ops/reviews/${review.tradeId}/summary`, {})); }
    catch (cause) { setError(friendlyError(cause)); }
    finally { setBusy(false); }
  }

  return <article className="panel stack">
    <div className="panel-heading"><h2>거래 #{review.tradeId}</h2><Badge tone="orange">검토 필요</Badge></div>
    <p className="subtle">행사 #{review.eventId} · 티켓 #{review.ticketId}</p>
    <ul className="policy-list">
      {review.priorPrice && <li>직전 매입가의 2배 이상 · {eth(review.priorPrice)} → {eth(review.price)} ETH</li>}
      {review.repeatCount > 0 && <li>동일 티켓 24시간 이내 {review.repeatCount}회 재판매</li>}
    </ul>
    <div><button className="button secondary small" disabled={busy} onClick={() => void summarize()}>{busy ? "요약 생성 중…" : "검토 요약 생성"}</button></div>
    {summary && <div className="notice neutral"><h3>AI 검토 요약</h3>{summary.summary && <p>{summary.summary}</p>}<ol className="policy-list">
      {summary.checks.map(check => <li key={check}>{check}</li>)}
    </ol><p className="subtle">근거 거래 {summary.evidenceIds.map(id => `#${id}`).join(", ")}</p></div>}
    {error && <ErrorBox error={error}/>}
    <details><summary>근거 거래 {review.evidence.length}건</summary><ul className="policy-list">
      {review.evidence.map(trade => <li key={trade.tradeId}>#{trade.tradeId} · {dateLabel(trade.createdAt)} · {eth(trade.gross)} ETH · {tradeStates[trade.status as 0 | 1 | 2]}<br/>
        <span title={`${trade.seller} → ${trade.buyer}`}>{shortAddress(trade.seller)} → {shortAddress(trade.buyer)}</span> · <button className="hash-button" title={trade.txHash} onClick={() => void navigator.clipboard.writeText(trade.txHash)}>해시 복사</button></li>)}
    </ul></details>
  </article>;
}

export function TradeReviews() {
  const wallet = useWallet();
  const roles = useQuery({ queryKey: ["private", "roles", wallet.address], queryFn: () => api<OperatorRoles>("ops/roles"), enabled: wallet.authenticated, refetchInterval: 5000 });
  const reviews = useQuery({ queryKey: ["private", "trade-reviews", wallet.address], queryFn: () => api<{ reviews: TradeReviewView[] }>("ops/reviews"), enabled: roles.data?.admin === true });
  return <><PageTitle title="이상거래 검토" description="검토 기준에 해당하는 체결과 근거 거래를 확인합니다."/>
    {!wallet.authenticated ? <div className="panel"><WalletRequired/></div>
      : roles.isLoading ? <Loading/>
      : roles.error ? <ErrorBox error={roles.error}/>
      : !roles.data?.admin ? <div className="panel"><Empty title="관리자 권한이 필요합니다" description="관리자 지갑으로 로그인해 주세요."/></div>
      : <section className="stack"><div className="panel-heading"><p className="subtle">시연 기준 · 직전 매입가 2배 이상 또는 동일 티켓 24시간 이내 3회 이상 재판매</p><button className="button secondary small" onClick={() => void reviews.refetch()} disabled={reviews.isFetching}>새로고침</button></div>
        {reviews.isLoading ? <Loading/> : reviews.error ? <ErrorBox error={reviews.error}/>
          : reviews.data?.reviews.length ? reviews.data.reviews.map(review => <ReviewItem key={`${review.tradeId}:${review.evidence.map(trade => trade.txHash).join(":")}`} review={review}/>)
            : <div className="panel"><Empty title="검토 기준에 해당하는 거래가 없습니다" description="새 체결이 있었으면 새로고침해 주세요."/></div>}
      </section>}
  </>;
}
