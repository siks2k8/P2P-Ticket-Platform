"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Copy, Download } from "lucide-react";
import type { EventView, TradeView } from "@ticket-chain/shared";
import { shortAddress, tradeStates } from "@ticket-chain/shared";
import { ticketAbi } from "@ticket-chain/shared/abi";
import { api, dateLabel, eth } from "@/lib/client";
import { publicChain, useWallet } from "@/components/providers";
import { TradeTimeline } from "@/components/ticket-evidence";
import { Badge, Empty, ErrorBox, Loading, PageTitle, WalletRequired } from "@/components/ui";
export default function TransactionsPage() {
  const wallet = useWallet();
  const query = useQuery({ queryKey: ["private", "trades", wallet.address], queryFn: () => api<{ trades: TradeView[]; events: EventView[] }>("me/trades"), enabled: wallet.authenticated, refetchInterval: 3000 });
  const credit = useQuery({ queryKey: ["private", "credit", wallet.address], queryFn: () => publicChain.readContract({ address: wallet.config!.address, abi: ticketAbi, functionName: "credits", args: [wallet.address!] }), enabled: wallet.authenticated && !!wallet.config, refetchInterval: 3000 });
  const [working, setWorking] = useState(false);
  const [openTrade, setOpenTrade] = useState<string | null>(null);
  const busy = working || ["signing", "pending"].includes(wallet.tx.phase);
  async function act(name: string, args: bigint[] = []) { setWorking(true); try { await wallet.send(name, args); } catch { /* transaction status is displayed globally */ } finally { setWorking(false); } }
  const trades = query.data?.trades ?? [];
  const escrowed = trades.filter(t => t.buyer === wallet.address?.toLowerCase() && t.status === 0).reduce((sum, trade) => sum + BigInt(trade.gross), 0n);
  return <><PageTitle title="거래 내역과 대금 관리" description="결제금의 보관 상태를 확인하고, 환불·정산금을 내 지갑으로 인출합니다."/>
    {!wallet.authenticated ? <div className="panel"><WalletRequired/></div> : <>
      <div className="metric-bar"><div className="metric"><span>내 결제금 · 계약 보관</span><strong>{eth(escrowed)}<small> ETH</small></strong></div><div className="metric"><span>환불·정산 배분금 · 인출 가능</span><strong>{credit.data !== undefined ? eth(credit.data) : "—"}<small> ETH</small></strong></div><div className="metric"><span>받을 금액을 한 번에 인출</span><button className="button small" disabled={busy || !credit.data} onClick={() => void act("withdraw")}><Download size={15}/>지갑으로 인출</button></div></div>
      <div className="notice neutral" style={{ marginBottom: 24 }}><p>환불 또는 정산 청구 후 ‘인출 가능 금액’에 반영됩니다. 지갑으로 인출해야 송금이 완료됩니다. 행사 취소 시 현재 소유자 여부와 관계없이 각 거래의 원 결제자가 자기 결제금 전액을 청구합니다.</p></div>
      {query.isLoading ? <Loading/> : query.error ? <ErrorBox error={query.error}/> : <div className="stack">{trades.length ? trades.map(trade => {
        const event = query.data?.events.find(e => e.id === trade.eventId);
        const buyer = trade.buyer === wallet.address?.toLowerCase();
        const seller = trade.seller === wallet.address?.toLowerCase();
        return <article className="panel transaction-card" key={trade.id}><div className="transaction-meta"><div><p className="subtle">거래 #{trade.id} · {dateLabel(trade.createdAt)}</p><h3>{event?.title} · 티켓 #{trade.ticketId.padStart(4, "0")}</h3></div><Badge tone={trade.status === 0 ? "orange" : "teal"}>{tradeStates[trade.status as 0 | 1 | 2]}</Badge></div><div className="price-summary"><div className="price-row"><span>{buyer ? "내 구매 금액" : "판매 금액"}</span><strong>{eth(trade.gross)} ETH</strong></div>{seller && trade.status === 0 && <div className="price-row"><span>정산 예정금 · 수수료 공제 후</span><strong>{eth(BigInt(trade.gross) - BigInt(trade.fee))} ETH</strong></div>}<div className="price-row"><span>판매자 → 구매자</span><strong>{shortAddress(trade.seller)} → {shortAddress(trade.buyer)}</strong></div></div><div className="transaction-meta"><button className="hash-button" title={trade.txHash} onClick={() => void navigator.clipboard.writeText(trade.txHash)}>{shortAddress(trade.txHash)}<Copy size={13}/></button>{trade.status === 0 && event?.state === 1 && buyer && <button className="button small" disabled={busy} onClick={() => void act("claimRefund", [BigInt(trade.id)])}>전액 환불 청구</button>}{trade.canRequestRefund && event?.state === 0 && <button className="button secondary small" disabled={busy} onClick={() => { if (window.confirm("최초 구매를 취소하고 전액을 환불받을까요? 티켓은 무효화됩니다.")) void act("refundPurchase", [BigInt(trade.id)]); }}>일반 환불 청구</button>}{trade.status === 0 && event?.state === 2 && seller && <button className="button small" disabled={busy} onClick={() => void act("claimSettlement", [BigInt(trade.id)])}>판매대금 정산 청구</button>}{trade.status === 0 && event?.state === 0 && <span className="subtle">행사 종료 및 관리자 정산 확정을 기다리고 있습니다.</span>}</div>
          <div><button type="button" className="button outline small" aria-expanded={openTrade === trade.id}
            onClick={() => setOpenTrade(current => current === trade.id ? null : trade.id)}>
            {openTrade === trade.id ? "거래 타임라인 닫기" : "거래 타임라인"}
          </button></div>
          {openTrade === trade.id && wallet.address && <TradeTimeline
            key={wallet.address} tradeId={trade.id} account={wallet.address} contract={wallet.config?.address}
          />}
        </article>;
      }) : <div className="panel"><Empty title="아직 거래 내역이 없습니다" description="구매와 재판매 내역이 이곳에 기록됩니다."/></div>}</div>}
    </>}
  </>;
}
