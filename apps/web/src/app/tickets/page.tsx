"use client";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { parseEther } from "viem";
import type { EventView, TicketView } from "@ticket-chain/shared";
import { feeFor } from "@ticket-chain/shared";
import { api, dateLabel, eth, friendlyError } from "@/lib/client";
import { publicChain, useWallet } from "@/components/providers";
import { AdmissionQr } from "@/components/admission-qr";
import { Badge, Empty, ErrorBox, Loading, PageTitle, WalletRequired } from "@/components/ui";

function resaleUnavailable(ticket: TicketView, event: EventView | undefined, chainTime: number | undefined) {
  if (ticket.used) return "입장에 사용한 티켓입니다.";
  if (ticket.listing) return "이미 판매 등록된 티켓입니다.";
  if (!event) return "행사 정보를 확인할 수 없습니다.";
  if (event.state === 1) return "취소된 행사입니다.";
  if (event.state !== 0) return "정산이 확정된 행사입니다.";
  if (chainTime === undefined) return "체인 시간을 확인하는 중입니다.";
  if (chainTime >= Date.parse(event.saleEndsAt)) return "재판매 마감 시간이 지났습니다.";
  return "";
}

export default function TicketsPage() {
  const wallet = useWallet();
  const query = useQuery({
    queryKey: ["private", "tickets", wallet.address],
    queryFn: () => api<{ tickets: TicketView[]; events: EventView[] }>("me/tickets"),
    enabled: wallet.authenticated,
    refetchInterval: 3000,
    refetchOnWindowFocus: true,
  });
  const chainTime = useQuery({
    queryKey: ["chain-time", wallet.config?.chainId],
    queryFn: async () => Number((await publicChain.getBlock({ blockTag: "latest", includeTransactions: false })).timestamp) * 1000,
    enabled: wallet.authenticated && !!wallet.config,
    refetchInterval: 3000,
  });
  const [selected, setSelected] = useState("");
  const [admission, setAdmission] = useState("");
  const [price, setPrice] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const priceInput = useRef<HTMLInputElement>(null);
  let priceWei = 0n;
  try { if (/^\d+(\.\d{1,18})?$/.test(price)) priceWei = parseEther(price); } catch { /* invalid form */ }
  const tickets = query.data?.tickets ?? [];
  const eventFor = (ticket: TicketView) => query.data?.events.find(event => event.id === ticket.eventId);
  const selectedTicket = tickets.find(ticket => ticket.id === selected);
  const selectedReason = selectedTicket ? resaleUnavailable(selectedTicket, eventFor(selectedTicket), chainTime.data) : "";
  const busy = working || ["signing", "pending"].includes(wallet.tx.phase);

  function focusPrice() {
    priceInput.current?.scrollIntoView({ block: "center" });
    priceInput.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (selected && !selectedReason) focusPrice();
  }, [selected, selectedReason]);

  async function resale() {
    if (!selectedTicket || selectedReason || priceWei <= 0n) return;
    setError("");
    setWorking(true);
    try {
      await wallet.send("listForResale", [BigInt(selectedTicket.id), priceWei]);
      setSelected("");
      setPrice("");
    } catch (cause) { setError(friendlyError(cause)); }
    finally { setWorking(false); }
  }

  async function cancelListing(id: string) {
    setWorking(true);
    try { await wallet.send("cancelListing", [BigInt(id)]); }
    catch { /* The wallet shows the transaction error. */ }
    finally { setWorking(false); }
  }

  return <>
    <PageTitle title="내 티켓과 재판매" description="보유 상태를 확인하고 원하는 가격으로 재판매를 등록합니다."/>
    {!wallet.authenticated ? <div className="panel"><WalletRequired/></div> : query.isLoading ? <Loading/> : query.error ? <ErrorBox error={query.error}/> :
      <div className="split">
        <section className="panel stack">
          <div className="panel-heading"><h2>내 티켓</h2><Badge>보유 {tickets.length}</Badge></div>
          {chainTime.isError && <ErrorBox error="체인 시간을 확인할 수 없습니다. 연결을 확인해 주세요."/>}
          {tickets.length ? tickets.map(ticket => {
            const event = eventFor(ticket);
            const reason = resaleUnavailable(ticket, event, chainTime.data);
            const admissionAvailable = event?.state === 0 && !ticket.used && !ticket.listing?.primary;
            return <article className="ticket-row" key={ticket.id}>
              <div className={`ticket-stripe ${ticket.listing ? "orange" : ""}`}/>
              <div className="ticket-row-body">
                <h3>{event?.title ?? `행사 #${ticket.eventId}`}</h3>
                <p>자유석 · #{ticket.id.padStart(4, "0")}</p>
                {event && <p>{dateLabel(event.startsAt)}</p>}
                {ticket.listing ? <p>판매가 {eth(ticket.listing.price)} ETH</p> : reason && <p>{reason}</p>}
              </div>
              <div className="ticket-row-actions">
                <Badge tone={event?.state === 1 ? "red" : ticket.listing ? "orange" : "teal"}>
                  {event?.state === 1 ? "행사 취소 · 무효" : ticket.used ? "입장 완료" : ticket.listing ? "판매 중" : "보유 중"}
                </Badge>
                {ticket.listing ? <button className="button secondary small" disabled={busy} onClick={() => void cancelListing(ticket.listing!.id)}>등록 취소</button> :
                  <button className="button small" disabled={busy || !!reason} onClick={() => {
                    if (ticket.id === selected) focusPrice();
                    else { setSelected(ticket.id); setPrice(""); }
                    setError("");
                  }}>재판매</button>}
                {admissionAvailable && <button className="button secondary small" onClick={() => setAdmission(admission === ticket.id ? "" : ticket.id)}>{admission === ticket.id ? "입장 QR 닫기" : "입장 QR"}</button>}
              </div>
              {admission === ticket.id && admissionAvailable && <AdmissionQr key={`${wallet.address}:${ticket.id}`} ticket={ticket} event={event}/>}
            </article>;
          }) : <Empty title="아직 보유한 티켓이 없습니다" description="행사를 찾아 첫 번째 티켓을 구매해 보세요."/>}
        </section>
        <section className="panel stack">
          <div className="panel-heading"><h2>재판매 등록</h2>{selectedTicket && <Badge tone="orange">#{selectedTicket.id.padStart(4, "0")}</Badge>}</div>
          <label className="field"><span>티켓</span><input value={selectedTicket ? `${eventFor(selectedTicket)?.title} · #${selectedTicket.id}` : "내 티켓에서 재판매할 티켓을 선택해 주세요"} readOnly/></label>
          <label className="field"><span>재판매 가격 · 테스트 ETH</span><input ref={priceInput} inputMode="decimal" placeholder="원하는 가격을 입력하세요" value={price} onChange={event => setPrice(event.target.value)} disabled={!selectedTicket || !!selectedReason || busy}/></label>
          <div className="price-summary">
            <div className="price-row"><span>플랫폼 수수료 (0.25%)</span><strong>{eth(feeFor(priceWei))} ETH</strong></div>
            <div className="price-row"><span>예상 정산금</span><strong>{eth(priceWei - feeFor(priceWei))} ETH</strong></div>
            <p className="subtle">구매자는 표시 가격만 결제합니다. 판매대금은 행사 정산 전까지 계약에 보관됩니다.</p>
          </div>
          <button className="button full" disabled={!selectedTicket || !!selectedReason || priceWei <= 0n || busy} onClick={() => void resale()}>{busy ? "처리 중…" : "재판매 등록 서명"}</button>
          {selectedReason && <p className="subtle">{selectedReason}</p>}
          {error && <ErrorBox error={error}/>}
        </section>
      </div>}
  </>;
}
