"use client";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check, ShieldCheck } from "lucide-react";
import type { EventView, TicketView } from "@ticket-chain/shared";
import { api, dateLabel, eth } from "@/lib/client";
import { useWallet } from "./providers";
import { Badge, Empty, ErrorBox, Loading, PageTitle, Poster, TrustNote } from "./ui";
export function EventDetail({ id }: { id: string }) {
  const query = useQuery({ queryKey: ["event", id], queryFn: () => api<{ event: EventView; tickets: TicketView[] }>(`events/${id}`), refetchInterval: 3000 });
  const [selected, setSelected] = useState<string>();
  const wallet = useWallet();
  if (query.isLoading) return <Loading/>;
  if (query.error || !query.data) return <ErrorBox error={query.error ?? "행사를 찾을 수 없습니다."}/>;
  const { event, tickets } = query.data;
  const saleOpen = event.state === 0 && new Date(event.saleEndsAt) > new Date();
  const available = saleOpen ? tickets.filter(t => t.listing) : [];
  const selectedTicket = available.find(t => t.id === selected) ?? available.find(t => t.owner !== wallet.address?.toLowerCase());
  const own = selectedTicket?.owner === wallet.address?.toLowerCase();
  return <>
    <Link className="back-link" href="/"><ArrowLeft size={14}/>전체 행사</Link>
    <PageTitle title={event.title} description={`${dateLabel(event.startsAt)} (KST) · ${event.location}`}/>
    <div className="detail-grid"><div><Poster title={event.posterTitle} theme={event.theme}/><p className="detail-poster-caption">발급자 {event.organizer.slice(0, 8)}…{event.organizer.slice(-4)} · 티켓 이력은 블록체인에 기록됩니다.</p><div className="event-about"><h2>행사 소개</h2><p>{event.description}</p></div></div>
      <section className="panel stack"><div className="panel-heading"><h2>티켓 선택</h2><Badge tone={saleOpen ? "teal" : "red"}>{saleOpen ? `${available.length}매 판매 중` : event.state === 1 ? "행사 취소" : "판매 종료"}</Badge></div>
        <div className="inline-status"><ShieldCheck size={16}/>소유권 검증 · 스마트 계약 대금 보관</div>
        <div className="ticket-options" aria-label="구매할 티켓">{available.length ? available.map(ticket => <button key={ticket.id} className="ticket-option" aria-pressed={ticket.id === selectedTicket?.id} onClick={() => setSelected(ticket.id)}><span className="radio">{ticket.id === selectedTicket?.id && <Check size={12}/>}</span><span className="ticket-option-info"><strong>자유석 · #{ticket.id.padStart(4, "0")}</strong><small>{ticket.listing?.primary ? "최초 발급" : "P2P 재판매"}{ticket.owner === wallet.address?.toLowerCase() ? " · 내 판매 티켓" : ""}</small></span><strong>{eth(ticket.listing!.price)} ETH</strong></button>) : <Empty title="구매 가능한 티켓이 없습니다" description={event.state === 1 ? "취소된 행사의 거래와 입장은 중지됩니다." : "판매 마감 시각 또는 매진 여부를 확인해 주세요."}/>}</div>
        <div className="price-summary"><div className="price-row"><span>선택 티켓</span><strong>{selectedTicket ? `#${selectedTicket.id.padStart(4, "0")}` : "—"}</strong></div><div className="price-row"><span>구매자 추가 수수료</span><strong>0 ETH</strong></div><div className="price-row total"><span>결제 금액</span><strong>{selectedTicket ? eth(selectedTicket.listing!.price) : "0"}<small> ETH</small></strong></div></div>
        <ul className="policy-list"><li>표시 가격만 결제합니다. 네트워크 가스비는 별도입니다.</li><li>판매자 정산금에서 거래금액의 0.25%를 공제합니다.</li><li>재판매 가격은 판매자가 자유롭게 정합니다.</li><li>판매 마감: {dateLabel(event.saleEndsAt)} (KST)</li><li>정산 확정 전 행사 취소 시 각 거래의 원 결제자가 전액 환불을 청구합니다.</li></ul>
        {selectedTicket && !own ? wallet.authenticated ? <Link className="button full" href={`/events/${id}/checkout?ticket=${selectedTicket.id}`}>구매 내용 확인<ArrowRight size={17}/></Link> : <button className="button full" onClick={wallet.openWallet}>지갑 연결 후 구매</button> : <button className="button full" disabled>{own ? "내가 판매하는 티켓입니다" : "현재 구매할 수 없습니다"}</button>}
      </section>
    </div><div style={{ marginTop: 28 }}><TrustNote/></div>
  </>;
}
