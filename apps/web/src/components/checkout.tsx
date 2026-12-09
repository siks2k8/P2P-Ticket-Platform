"use client";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { encodeFunctionData } from "viem";
import { ticketAbi } from "@ticket-chain/shared/abi";
import type { EventView, TicketView } from "@ticket-chain/shared";
import { feeFor } from "@ticket-chain/shared";
import { api, dateLabel, eth } from "@/lib/client";
import { publicChain, useWallet } from "./providers";
import { Badge, ErrorBox, Loading, PageTitle, TransactionNotice, WalletRequired } from "./ui";
import { PurchaseEvidence } from "./ticket-evidence";
import type { PurchaseVerification } from "@/lib/evidence";
export function Checkout({ id, ticketId }: { id: string; ticketId: string }) {
  const wallet = useWallet();
  const query = useQuery({ queryKey: ["event", id], queryFn: () => api<{ event: EventView; tickets: TicketView[] }>(`events/${id}`) });
  const [agreed, setAgreed] = useState(false);
  const [purchased, setPurchased] = useState(false);
  const [working, setWorking] = useState(false);
  const [priceSnapshot, setPriceSnapshot] = useState<{ listingId: string; price: string } | null>(null);
  const selectedTicket = query.data?.tickets.find(t => t.id === ticketId);
  const currentListing = selectedTicket?.listing;
  const verificationRoute = currentListing
    ? `events/${id}/tickets/${ticketId}/verification?listingId=${currentListing.id}&price=${currentListing.price}`
    : null;
  const verification = useQuery({
    queryKey: ["private", "purchase-verification", wallet.address, wallet.config?.address, verificationRoute],
    queryFn: () => api<PurchaseVerification>(verificationRoute!),
    enabled: wallet.authenticated && !purchased && !!verificationRoute,
    refetchInterval: 15000,
    retry: false,
  });
  const quote = useQuery({
    queryKey: ["private", "purchase-quote", wallet.address, wallet.config?.address, currentListing?.id, currentListing?.price],
    enabled: wallet.authenticated && !!wallet.config && !!currentListing && !purchased && !working &&
      selectedTicket?.owner !== wallet.address?.toLowerCase() && query.data?.event.state === 0,
    refetchInterval: 15000,
    retry: false,
    async queryFn() {
      const address = wallet.address!;
      const value = BigInt(currentListing!.price);
      const balance = await publicChain.getBalance({ address });
      if (balance < value) return { fee: null, shortfall: value - balance };
      const data = encodeFunctionData({ abi: ticketAbi, functionName: "buy", args: [BigInt(currentListing!.id), value] });
      const [gas, fees] = await Promise.all([
        publicChain.estimateGas({ account: address, to: wallet.config!.address, data, value }),
        publicChain.estimateFeesPerGas(),
      ]);
      const fee = gas * fees.maxFeePerGas;
      return { fee, shortfall: value + fee > balance ? value + fee - balance : 0n };
    },
  });
  if (query.isLoading) return <Loading/>;
  if (query.error || !query.data) return <ErrorBox error={query.error ?? "구매 정보를 확인해 주세요."}/>;
  const { event } = query.data;
  const ticket = selectedTicket;
  const listing = priceSnapshot ?? (currentListing ? { listingId: currentListing.id, price: currentListing.price } : null);
  const shortfall = quote.data?.shortfall ?? 0n;
  const busy = working || ["signing", "pending"].includes(wallet.tx.phase);
  const blockedByVerification = !!verificationRoute && (!!verification.error || verification.data?.available !== true);
  async function buy() {
    if (!listing || !agreed || blockedByVerification) return;
    setPriceSnapshot(listing); setWorking(true);
    try {
      await wallet.send("buy", [BigInt(listing.listingId), BigInt(listing.price)], BigInt(listing.price));
      setPurchased(true);
    } catch {
      setPriceSnapshot(null);
    } finally {
      setWorking(false);
    }
  }
  const steps = [
    ["지갑 서명 및 거래 생성", "구매 가격과 판매 등록 상태를 계약이 검증합니다."],
    ["대금 보관 · 소유권 이전", "하나의 거래에서 함께 처리되고, 실패하면 모두 취소됩니다."],
    ["행사 종료 대기", "정산 전까지 판매자에게 대금이 지급되지 않습니다."],
    ["판매자 정산", "관리자 정산 확정 후 판매자가 99.75%를 청구합니다."],
  ];
  return <>
    <Link className="back-link" href={`/events/${id}`}><ArrowLeft size={14}/>티켓 선택으로</Link><PageTitle title={purchased ? "티켓이 내 지갑으로 도착했습니다" : "구매 내용을 확인해 주세요"} description="지갑 서명부터 블록체인 확정까지 거래 상태를 안내합니다."/>
    {!wallet.authenticated ? <div className="panel"><WalletRequired/></div> : <div className="split"><section className="panel stack"><div className="panel-heading"><h2>거래 진행 상태</h2><Badge tone={purchased ? "teal" : "orange"}>{purchased ? "구매 완료" : busy ? "처리 중" : "서명 대기"}</Badge></div><ol className="step-list">{steps.map(([title, description], i) => <li key={title} className={`step ${purchased && i < 2 ? "complete" : busy && i < 2 ? "current" : ""}`}><span className="step-number">{purchased && i < 2 ? <Check size={17}/> : i + 1}</span><div className="step-text"><strong>{title}</strong><p>{description}</p></div><Badge tone={purchased && i < 2 ? "teal" : "gray"}>{purchased && i < 2 ? "확정" : "대기"}</Badge></li>)}</ol><TransactionNotice inline/>{purchased && <Link className="button full" href="/tickets">내 티켓 확인<ArrowRight size={17}/></Link>}</section>
      <section className="panel stack"><h2>구매 명세</h2><div className="purchase-ticket"><span className="mini-ticket">IN</span><div><h3>{event.title}</h3><p>자유석 · #{ticketId.padStart(4, "0")}</p><p>{dateLabel(event.startsAt)} · {event.location}</p></div></div><div className="price-summary"><div className="price-row"><span>티켓 가격</span><strong>{listing ? eth(listing.price) : "—"} ETH</strong></div><div className="price-row"><span>구매자 추가 수수료</span><strong>0 ETH</strong></div><div className="price-row total"><span>총 결제금</span><strong>{listing ? eth(listing.price) : "—"}<small> ETH</small></strong></div><p className="subtle">판매대금에서 {listing ? eth(feeFor(BigInt(listing.price))) : "0"} ETH (0.25%)를 공제합니다. 구매금에 추가되지 않습니다.</p></div>
        <div className="notice neutral"><p>행사 취소 시 거래별 결제금 전액을 환불 청구할 수 있습니다. 가스비는 네트워크 비용으로 환불되지 않습니다. 현재 단순 변심 환불은 지원하지 않습니다.</p></div>
        {!purchased && <>
          <PurchaseEvidence evidence={verification.data} error={verification.error} fetching={verification.isFetching} route={verificationRoute} refresh={() => void verification.refetch()}/>
          {quote.data?.fee != null && <div className="price-row"><span>예상 가스비 상한</span><strong>{eth(quote.data.fee)} ETH</strong></div>}
          {shortfall > 0n && <div className="notice neutral"><div><strong>테스트 ETH 잔액이 부족합니다.</strong><p>{eth(shortfall)} ETH{quote.data?.fee == null ? " 이상과 가스비" : " 정도"}가 더 필요합니다. 시연 운영자에게 충전을 요청하세요.</p><button className="text-button" onClick={wallet.openWallet}>지갑 주소 확인</button></div></div>}
          <label className="checkbox-row"><input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} disabled={busy}/><span>가격, 대금 보관, 취소·정산 정책을 확인했습니다.</span></label>
          <button className="button full" disabled={!agreed || busy || blockedByVerification || shortfall > 0n || !ticket?.listing || ticket.owner === wallet.address?.toLowerCase() || event.state !== 0 || new Date(event.saleEndsAt) <= new Date()} onClick={() => void buy()}>{busy ? "블록체인 처리 중…" : "지갑에서 서명하고 구매"}</button>
          {!ticket?.listing && <p className="subtle">이미 구매되었거나 등록이 취소된 티켓입니다.</p>}
        </>}
      </section>
    </div>}
  </>;
}
