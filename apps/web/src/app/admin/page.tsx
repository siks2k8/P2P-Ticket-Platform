"use client";
import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { getAddress, isAddress, parseEther, zeroAddress } from "viem";
import { ticketAbi } from "@ticket-chain/shared/abi";
import type { EventView } from "@ticket-chain/shared";
import { api, dateLabel, friendlyError } from "@/lib/client";
import { publicChain, useWallet } from "@/components/providers";
import { Badge, Empty, ErrorBox, Loading, PageTitle, WalletRequired } from "@/components/ui";
import { PosterImport } from "@/components/poster-import";
import { ORGANIZER_ROLE, posterDateToLocal, type OperatorRoles, type PosterDraft } from "@/lib/operations";

export default function AdminPage() {
  const wallet = useWallet();
  const events = useQuery({ queryKey: ["events"], queryFn: () => api<{ events: EventView[] }>("events"), refetchInterval: 3000 });
  const roles = useQuery({ queryKey: ["private", "roles", wallet.address], queryFn: () => api<OperatorRoles>("ops/roles"), enabled: wallet.authenticated, refetchInterval: 5000 });
  const formRef = useRef<HTMLFormElement>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [working, setWorking] = useState(false);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [organizerAddress, setOrganizerAddress] = useState("");
  const [inspectorAddress, setInspectorAddress] = useState("");
  const [inspectorEvent, setInspectorEvent] = useState("");
  const [posterVersion, setPosterVersion] = useState(0);
  const busy = working || ["signing", "pending"].includes(wallet.tx.phase);
  const admin = roles.data?.admin === true;
  const organizer = roles.data?.organizer === true;
  const ownEvents = events.data?.events.filter(event => admin || event.organizer === wallet.address?.toLowerCase()) ?? [];

  function applyPoster(draft: PosterDraft) {
    const entries = { title: draft.title, location: draft.location, startsAt: posterDateToLocal(draft.startsAtKst) };
    for (const [name, value] of Object.entries(entries)) {
      const field = formRef.current?.elements.namedItem(name);
      if (field instanceof HTMLInputElement && value && !field.value) field.value = value;
    }
  }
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
      await events.refetch(); form.reset(); setPosterVersion(value => value + 1); setMessage(`행사 #${created.args.eventId} 등록 완료. 행사 운영에서 티켓을 발급하세요.`);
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

  async function changePermission(kind: "organizer" | "inspector", approved: boolean) {
    const input = (kind === "organizer" ? organizerAddress : inspectorAddress).trim();
    setError(""); setMessage("");
    if (!isAddress(input, { strict: false }) || input.toLowerCase() === zeroAddress) { setError("유효한 지갑 주소를 입력해 주세요."); return; }
    setWorking(true);
    try {
      const address = getAddress(input);
      if (kind === "organizer") await wallet.send(approved ? "grantRole" : "revokeRole", [ORGANIZER_ROLE, address]);
      else await wallet.send("setInspector", [BigInt(inspectorEvent), address, approved]);
      setMessage(`${kind === "organizer" ? "발급자" : "검표자"} ${approved ? "승인" : "회수"} 완료.`);
    } catch (cause) { setError(friendlyError(cause)); }
    finally { setWorking(false); }
  }

  return <><PageTitle title="행사와 티켓 관리" description="행사를 등록하고 티켓 발급과 현장 운영을 관리합니다."/>
    {!wallet.authenticated ? <div className="panel"><WalletRequired/></div> : roles.isLoading ? <Loading/> : roles.error ? <ErrorBox error={roles.error}/>
      : !admin && !organizer ? <div className="panel"><Empty title="행사 관리 권한이 필요합니다" description="검표자라면 현장 검표 화면을 이용해 주세요."/><Link className="button secondary" href="/check-in">현장 검표</Link></div>
      : <div className="stack">
        {admin && <section className="panel stack">
          <div className="panel-heading"><h2>운영 권한</h2><div className="action-row"><Link className="button secondary small" href="/check-in">현장 검표</Link><Link className="button secondary small" href="/admin/reviews">이상거래 검토</Link></div></div>
          <div className="form-grid">
            <div className="stack"><label className="field"><span>발급자 지갑 주소</span><input value={organizerAddress} placeholder="0x…" onChange={e => setOrganizerAddress(e.target.value)} disabled={busy}/></label>
              <div className="action-row"><button className="button small" disabled={busy || !organizerAddress} onClick={() => void changePermission("organizer", true)}>발급자 승인</button><button className="button secondary small" disabled={busy || !organizerAddress} onClick={() => void changePermission("organizer", false)}>발급 권한 회수</button></div></div>
            <div className="stack"><label className="field"><span>검표 행사</span><select value={inspectorEvent} disabled={busy} onChange={e => setInspectorEvent(e.target.value)}><option value="">행사를 선택하세요</option>{ownEvents.map(event => <option key={event.id} value={event.id}>{event.title}</option>)}</select></label>
              <label className="field"><span>검표자 지갑 주소</span><input value={inspectorAddress} placeholder="0x…" onChange={e => setInspectorAddress(e.target.value)} disabled={busy}/></label>
              <div className="action-row"><button className="button small" disabled={busy || !inspectorEvent || !inspectorAddress} onClick={() => void changePermission("inspector", true)}>검표자 승인</button><button className="button secondary small" disabled={busy || !inspectorEvent || !inspectorAddress} onClick={() => void changePermission("inspector", false)}>검표 권한 회수</button></div></div>
          </div>
        </section>}
        {error && <ErrorBox error={error}/>}
        {message && <p className="form-status" role="status">{message}</p>}
        <div className="split">
          {organizer && <section className="panel stack"><h2>새 행사 등록</h2>
            <PosterImport key={`${wallet.address}:${posterVersion}`} disabled={busy} onDraft={applyPoster}/>
            <form ref={formRef} onSubmit={e => void create(e)} className="stack">
              <label className="field"><span>행사명</span><input name="title" required maxLength={80} placeholder="행사명을 입력하세요"/></label>
              <div className="form-grid"><label className="field"><span>종류</span><select name="category"><option>공연</option><option>전시</option><option>지역행사</option></select></label><label className="field"><span>포스터 테마</span><select name="theme"><option value="orange">오렌지</option><option value="teal">틸</option><option value="blue">블루</option><option value="pink">핑크</option></select></label></div>
              <label className="field"><span>장소</span><input name="location" required maxLength={100} placeholder="지역 · 행사장"/></label>
              <div className="form-grid"><label className="field"><span>시작 시각 · 기기 현지 시간</span><input name="startsAt" type="datetime-local" required/></label><label className="field"><span>종료 시각 · 기기 현지 시간</span><input name="endsAt" type="datetime-local" required/></label></div>
              <label className="field"><span>행사 설명</span><textarea name="description" rows={3} maxLength={2000} required/></label>
              <p className="subtle">판매는 시작 1시간 전에 마감합니다. 종료 24시간 이후 관리자 확인을 거쳐 정산을 확정합니다.</p>
              <button className="button full" disabled={busy}>{busy ? "처리 중…" : "지갑 서명으로 행사 등록"}</button>
            </form></section>}
          <section className="panel stack"><div className="panel-heading"><h2>행사 운영</h2><Badge tone="blue">{admin ? "관리자" : "발급자"}</Badge></div>
            {events.error && <ErrorBox error={events.error}/>}
            {ownEvents.map(event => <div className="admin-event" key={event.id}>
              <div className="panel-heading"><h3>{event.title}</h3><Badge tone={event.state === 1 ? "red" : event.state === 2 ? "teal" : "orange"}>{["판매 중", "취소", "정산 확정"][event.state]}</Badge></div>
              <p className="subtle">#{event.id} · {dateLabel(event.startsAt)} · 판매 {event.available}매</p>
              <div className="admin-actions">
                {organizer && event.organizer === wallet.address?.toLowerCase() && <><input aria-label={`${event.title} 발급 가격 ETH`} inputMode="decimal" value={prices[event.id] ?? "0.01"} onChange={e => setPrices({ ...prices, [event.id]: e.target.value })} disabled={busy || event.state !== 0}/><button className="button small" disabled={busy || event.state !== 0 || new Date(event.saleEndsAt) <= new Date()} onClick={() => void action("issueTicket", event.id)}>1매 발급</button></>}
                {admin && <><button className="button outline small" disabled={busy || event.state !== 0} onClick={() => { if (window.confirm(`‘${event.title}’ 행사를 취소할까요? 티켓이 무효화되고 전액 환불 대상이 됩니다.`)) void action("cancelEvent", event.id); }}>행사 취소</button><button className="button secondary small" disabled={busy || event.state !== 0 || new Date(event.settlementAt) > new Date()} onClick={() => { if (window.confirm("실제 행사 종료를 확인하고 정산을 확정할까요? 이후 취소할 수 없습니다.")) void action("settleEvent", event.id); }}>정산 확정</button></>}
              </div><p className="subtle">정산 가능: {dateLabel(event.settlementAt)} (KST)</p>
            </div>)}
            {!ownEvents.length && <Empty title="등록된 행사가 없습니다" description="행사를 등록하면 여기에서 티켓을 발급할 수 있습니다."/>}
          </section>
        </div>
      </div>}
  </>;
}
