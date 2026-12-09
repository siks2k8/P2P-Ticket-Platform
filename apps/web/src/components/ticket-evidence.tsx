"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { api, friendlyError } from "@/lib/client";
import { evidenceFingerprint, type EvidenceExplanation, type EvidenceSnapshot, type PurchaseVerification } from "@/lib/evidence";
import { Badge, ErrorBox, Loading } from "./ui";

function EvidenceContent({ evidence, route, explicitDetails }: { evidence: EvidenceSnapshot; route: string; explicitDetails?: boolean }) {
  const explanation = useMutation({ mutationFn: () => api<EvidenceExplanation>(route, {}) });
  const result = explanation.data;
  const current = result?.fingerprint === evidenceFingerprint(evidence.items);

  return <>
    <ol className="evidence-list">
      {evidence.items.map(item => <li key={item.id}>
        <div className="transaction-meta"><strong>{item.label}</strong><Badge tone={item.tone}>{item.value}</Badge></div>
        {(explicitDetails || item.tone === "red") && <p className="subtle">{item.detail}</p>}
      </li>)}
    </ol>
    <div className="transaction-meta">
      <span className="subtle">체인 블록 #{evidence.block} 기준</span>
      <button type="button" className="button outline small" disabled={explanation.isPending} onClick={() => explanation.mutate()}>
        {explanation.isPending ? "AI 요약 생성 중…" : "AI로 근거 요약"}
      </button>
    </div>
    {explanation.error && <p role="status" className="subtle">{friendlyError(explanation.error)} 위의 체인 근거를 확인할 수 있습니다.</p>}
    {result && current && <div className="notice neutral" role="status"><div><strong>AI가 골라 정리한 근거</strong>
      <ul className="policy-list">{result.highlights.map(id => <li key={id}>{evidence.items.find(item => item.id === id)?.detail}</li>)}</ul>
    </div></div>}
    {result && !current && <p role="status" className="subtle">거래 상태가 바뀌었습니다. 최신 상태에서 다시 요약할 수 있습니다.</p>}
  </>;
}

export function PurchaseEvidence({ evidence, error, fetching, route, refresh }: {
  evidence?: PurchaseVerification;
  error: Error | null;
  fetching: boolean;
  route: string | null;
  refresh: () => void;
}) {
  return <section className="price-summary" aria-label="구매 전 티켓 검증">
    <div className="transaction-meta"><h3>구매 전 티켓 검증</h3>
      {evidence && !error && <Badge tone={evidence.available ? "teal" : "red"}>{evidence.available ? "현재 거래 가능" : "현재 거래 불가"}</Badge>}
    </div>
    {!route ? <p className="subtle">현재 이 티켓의 활성 판매 등록이 없습니다.</p>
      : error ? <div><p role="status" className="subtle">체인 상태를 확인할 수 없습니다.</p><button type="button" className="button outline small" onClick={refresh} disabled={fetching}>다시 확인</button></div>
      : !evidence ? <p role="status" className="subtle">체인 상태를 확인 중입니다.</p>
      : <EvidenceContent key={route} evidence={evidence} route={route}/>}
  </section>;
}

export function TradeTimeline({ tradeId, account, contract }: { tradeId: string; account: string; contract?: string }) {
  const route = `me/trades/${tradeId}/timeline`;
  const timeline = useQuery({
    queryKey: ["private", "trade-timeline", account, contract, tradeId],
    queryFn: () => api<EvidenceSnapshot>(route),
    refetchInterval: 15000,
  });
  return <div className="price-summary">
    {timeline.isLoading ? <Loading/> : timeline.error ? <div>
      <ErrorBox error={timeline.error}/>
      <button type="button" className="button outline small" disabled={timeline.isFetching} onClick={() => void timeline.refetch()}>다시 확인</button>
    </div> : timeline.data && <EvidenceContent evidence={timeline.data} route={route} explicitDetails/>}
  </div>;
}
