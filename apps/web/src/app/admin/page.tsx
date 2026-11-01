"use client";
import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { parseEther } from "viem";
import { ticketAbi } from "@ticket-chain/shared/abi";
import type { EventView } from "@ticket-chain/shared";
import { api, dateLabel, friendlyError } from "@/lib/client";
import { publicChain, useWallet } from "@/components/providers";
import { Badge, Empty, ErrorBox, PageTitle, WalletRequired } from "@/components/ui";

export default function AdminPage() {
  const wallet = useWallet();
  const events = useQuery({ queryKey: ["events"], queryFn: () => api<{ events: EventView[] }>("events"), refetchInterval: 3000 });
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [working, setWorking] = useState(false);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const busy = working || ["signing", "pending"].includes(wallet.tx.phase);
  const admin = wallet.authenticated && wallet.address?.toLowerCase() === wallet.config?.admin.toLowerCase();
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setError(""); setMessage(""); setWorking(true);
    try {
      const startsAt = Math.floor(new Date(String(data.get("startsAt"))).getTime() / 1000);
      const endsAt = Math.floor(new Date(String(data.get("endsAt"))).getTime() / 1000);
      if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt) || startsAt <= Date.now() / 1000 + 3600 || endsAt <= startsAt) throw new Error("시작 시각은 현재보다 1시간 이후, 종료 시각은 시작 이후로 설정해 주세요.");
      const hash = await wallet.send("createEvent", [BigInt(startsAt - 3600), BigInt(startsAt), BigInt(endsAt), BigInt(endsAt + 86400)]);
      const receipt = await publicChain.waitForTransactionReceipt({ hash });
      const { parseEventLogs } = await import("viem");
      const created = parseEventLogs({ abi: ticketAbi, eventName: "EventCreated", logs: receipt.logs })[0];
      if (!created) throw new Error("행사 생성 결과를 찾을 수 없습니다.");
      await api(`events/${created.args.eventId}/metadata`, { title: data.get("title"), category: data.get("category"), location: data.get("location"), description: data.get("description"), posterTitle: data.get("title"), theme: data.get("theme") });
      await events.refetch(); form.reset(); setMessage(`행사 #${created.args.eventId} 등록 완료. 오른쪽에서 티켓을 발급하세요.`);
    } catch (e) { setError(friendlyError(e)); }
    finally { setWorking(false); }
  }
  async function action(name: string, id: string) {
    setError(""); setMessage(""); setWorking(true);
    try {
      const args = [BigInt(id)];
      if (name === "issueTicket") {
        const input = prices[id] ?? "0.01";
        if (!/^\d+(\.\d{1,18})?$/.test(input) || parseEther(input) <= 0n) throw new Error("0보다 큰 ETH 가격을 입력해 주세요.");
        args.push(parseEther(input));
      }
      await wallet.send(name, args); setMessage(name === "issueTicket" ? "티켓 1매를 발급하고 판매 등록했습니다." : name === "cancelEvent" ? "행사를 취소했습니다. 결제자는 거래 내역에서 전액 환불을 청구할 수 있습니다." : "행사 정산을 확정했습니다.");
    } catch (e) { setError(friendlyError(e)); }
    finally { setWorking(false); }
  }
  return <><PageTitle title="행사와 티켓 관리" description="승인된 발급자가 행사를 등록하고 티켓을 발급합니다."/>
    {!wallet.authenticated ? <div className="panel"><WalletRequired/></div> : !admin ? <div className="panel"><Empty title="관리 권한이 필요합니다" description="현재 단계에서는 최초 관리자 지갑으로 행사 발급과 운영을 시연합니다."/></div> : <div className="split"><section className="panel stack"><h2>새 행사 등록</h2><form onSubmit={e => void create(e)} className="stack"><label className="field"><span>행사명</span><input name="title" required maxLength={80} placeholder="행사명을 입력하세요"/></label><div className="form-grid"><label className="field"><span>종류</span><select name="category"><option>공연</option><option>전시</option><option>지역행사</option></select></label><label className="field"><span>포스터 테마</span><select name="theme"><option value="orange">오렌지</option><option value="teal">틸</option><option value="blue">블루</option><option value="pink">핑크</option></select></label></div><label className="field"><span>장소</span><input name="location" required maxLength={100} placeholder="지역 · 행사장"/></label><div className="form-grid"><label className="field"><span>시작 시각 · 기기 현지 시간</span><input name="startsAt" type="datetime-local" required/></label><label className="field"><span>종료 시각 · 기기 현지 시간</span><input name="endsAt" type="datetime-local" required/></label></div><label className="field"><span>행사 설명</span><textarea name="description" rows={3} maxLength={2000} required/></label><p className="subtle">판매는 시작 1시간 전에 마감합니다. 종료 24시간 이후 관리자 확인을 거쳐 정산을 확정합니다.</p><button className="button full" disabled={busy}>{busy ? "처리 중…" : "지갑 서명으로 행사 등록"}</button></form>{error && <ErrorBox error={error}/>}<p className="form-status" role="status">{message}</p></section>
      <section className="panel stack"><div className="panel-heading"><h2>행사 운영</h2><Badge tone="blue">관리자</Badge></div>{events.error && <ErrorBox error={events.error}/>}<div className="notice neutral"><p>행사 취소는 티켓을 무효화하며 되돌릴 수 없습니다. 정산 확정 후에는 취소로 전환할 수 없습니다.</p></div>{events.data?.events.map(event => <div className="admin-event" key={event.id}><div className="panel-heading"><h3>{event.title}</h3><Badge tone={event.state === 1 ? "red" : event.state === 2 ? "teal" : "orange"}>{["판매 중", "취소", "정산 확정"][event.state]}</Badge></div><p className="subtle">#{event.id} · {dateLabel(event.startsAt)} · 판매 {event.available}매</p><div className="admin-actions"><input aria-label={`${event.title} 발급 가격 ETH`} inputMode="decimal" value={prices[event.id] ?? "0.01"} onChange={e => setPrices({ ...prices, [event.id]: e.target.value })} disabled={busy || event.state !== 0}/><button className="button small" disabled={busy || event.state !== 0 || new Date(event.saleEndsAt) <= new Date()} onClick={() => void action("issueTicket", event.id)}>1매 발급</button><button className="button outline small" disabled={busy || event.state !== 0} onClick={() => { if (window.confirm(`‘${event.title}’ 행사를 취소할까요? 티켓이 무효화되고 전액 환불 대상이 됩니다.`)) void action("cancelEvent", event.id); }}>행사 취소</button><button className="button secondary small" disabled={busy || event.state !== 0 || new Date(event.settlementAt) > new Date()} onClick={() => { if (window.confirm("실제 행사 종료를 확인하고 정산을 확정할까요? 이후 취소할 수 없습니다.")) void action("settleEvent", event.id); }}>정산 확정</button></div><p className="subtle">정산 가능: {dateLabel(event.settlementAt)} (KST)</p></div>)}</section>
    </div>}
  </>;
}
