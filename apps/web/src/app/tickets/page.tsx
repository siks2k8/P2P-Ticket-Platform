"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { parseEther } from "viem";
import type { EventView, TicketView } from "@ticket-chain/shared";
import { feeFor } from "@ticket-chain/shared";
import { api, dateLabel, eth, friendlyError } from "@/lib/client";
import { useWallet } from "@/components/providers";
import { Badge, Empty, ErrorBox, Loading, PageTitle, WalletRequired } from "@/components/ui";
export default function TicketsPage() {
  const wallet = useWallet();
  const query = useQuery({ queryKey: ["private", "tickets", wallet.address], queryFn: () => api<{ tickets: TicketView[]; events: EventView[] }>("me/tickets"), enabled: wallet.authenticated, refetchInterval: 3000 });
  const [selected, setSelected] = useState("");
  const [price, setPrice] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  let priceWei = 0n;
  try { if (/^\d+(\.\d{1,18})?$/.test(price)) priceWei = parseEther(price); } catch { /* invalid form */ }
  const tickets = query.data?.tickets ?? [];
  const eventFor = (ticket: TicketView) => query.data?.events.find(e => e.id === ticket.eventId);
  const selectedTicket = tickets.find(t => t.id === selected);
  const busy = working || ["signing", "pending"].includes(wallet.tx.phase);
  async function resale() {
    if (!selectedTicket || priceWei <= 0n) return;
    setError(""); setWorking(true);
    try { await wallet.send("listForResale", [BigInt(selectedTicket.id), priceWei]); setSelected(""); setPrice(""); } catch (e) { setError(friendlyError(e)); } finally { setWorking(false); }
  }
  return <><PageTitle title="내 티켓과 재판매" description="보유 상태를 확인하고 원하는 가격으로 재판매를 등록합니다."/>
    {!wallet.authenticated ? <div className="panel"><WalletRequired/></div> : query.isLoading ? <Loading/> : query.error ? <ErrorBox error={query.error}/> : <div className="split"><section className="panel stack"><div className="panel-heading"><h2>내 티켓</h2><Badge>보유 {tickets.length}</Badge></div>{tickets.length ? tickets.map(ticket => { const event = eventFor(ticket); const tradable = event?.state === 0 && new Date(event.saleEndsAt) > new Date() && !ticket.used; return <article className="ticket-row" key={ticket.id}><div className={`ticket-stripe ${ticket.listing ? "orange" : ""}`}/><div className="ticket-row-body"><h3>{event?.title ?? `행사 #${ticket.eventId}`}</h3><p>자유석 · #{ticket.id.padStart(4, "0")}</p><p>{event && dateLabel(event.startsAt)}</p>{ticket.listing && <p>판매가 {eth(ticket.listing.price)} ETH</p>}</div><div className="ticket-row-actions"><Badge tone={event?.state === 1 ? "red" : ticket.listing ? "orange" : "teal"}>{event?.state === 1 ? "행사 취소 · 무효" : ticket.used ? "입장 완료" : ticket.listing ? "판매 중" : "보유 중"}</Badge>{ticket.listing ? <button className="button secondary small" disabled={busy} onClick={() => { setWorking(true); void wallet.send("cancelListing", [BigInt(ticket.listing!.id)]).catch(() => {}).finally(() => setWorking(false)); }}>등록 취소</button> : <button className="button small" disabled={busy || !tradable} onClick={() => { setSelected(ticket.id); setError(""); }}>재판매</button>}</div></article>; }) : <Empty title="아직 보유한 티켓이 없습니다" description="행사를 찾아 첫 번째 티켓을 구매해 보세요."/>}</section>
      <section className="panel stack"><div className="panel-heading"><h2>재판매 등록</h2>{selectedTicket && <Badge tone="orange">#{selectedTicket.id.padStart(4, "0")}</Badge>}</div><label className="field"><span>티켓</span><input value={selectedTicket ? `${eventFor(selectedTicket)?.title} · #${selectedTicket.id}` : "왼쪽에서 티켓을 선택해 주세요"} readOnly/></label><label className="field"><span>재판매 가격 · 테스트 ETH</span><input inputMode="decimal" placeholder="원하는 가격을 입력하세요" value={price} onChange={e => setPrice(e.target.value)} disabled={!selectedTicket || busy}/></label><div className="price-summary"><div className="price-row"><span>플랫폼 수수료 (0.25%)</span><strong>{eth(feeFor(priceWei))} ETH</strong></div><div className="price-row"><span>예상 정산금</span><strong>{eth(priceWei - feeFor(priceWei))} ETH</strong></div><p className="subtle">구매자는 표시 가격만 결제합니다. 판매대금은 행사 정산 전까지 계약에 보관됩니다.</p></div><button className="button full" disabled={!selectedTicket || priceWei <= 0n || busy} onClick={() => void resale()}>{busy ? "처리 중…" : "재판매 등록 서명"}</button>{error && <ErrorBox error={error}/>}<p className="subtle">입장 QR 및 검표 기능은 다음 구현 단계에서 연결합니다.</p></section>
    </div>}
  </>;
}
