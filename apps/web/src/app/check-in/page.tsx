"use client";

import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ticketAbi } from "@ticket-chain/shared/abi";
import type { EventView } from "@ticket-chain/shared";
import { QrScanner } from "@/components/qr-scanner";
import { publicChain, useWallet } from "@/components/providers";
import { Badge, ErrorBox, PageTitle, WalletRequired } from "@/components/ui";
import { readAdmission } from "@/lib/admission";
import { api, friendlyError } from "@/lib/client";

export default function CheckInPage() {
  const wallet = useWallet();
  const [eventId, setEventId] = useState("");
  const [code, setCode] = useState("");
  const [accepted, setAccepted] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const events = useQuery({ queryKey: ["events"], queryFn: () => api<{ events: EventView[] }>("events"), enabled: wallet.authenticated });
  const permission = useQuery({ queryKey: ["private", "inspector", wallet.address, wallet.config?.address, eventId],
    enabled: wallet.authenticated && !!wallet.config && !!eventId,
    queryFn: () => publicChain.readContract({ address: wallet.config!.address, abi: ticketAbi, functionName: "inspectors", args: [BigInt(eventId), wallet.address!] }),
    refetchInterval: 5000,
  });
  const receive = useCallback((payload: string) => { setCode(payload); setAccepted(""); setError(""); }, []);

  async function confirm() {
    if (!wallet.config || !permission.data || working) return;
    setError("");
    setAccepted("");
    setWorking(true);
    try {
      const result = readAdmission(code, wallet.config.chainId, wallet.config.address);
      if (String(result.eventId) !== eventId) throw new Error("선택한 행사에 해당하는 QR을 스캔해 주세요.");
      await wallet.send("useTicket", [result.eventId, result.ticketId, result.expiresAt, result.nonce, result.signature]);
      setAccepted(String(result.ticketId));
      setCode("");
    } catch (cause) { setError(friendlyError(cause)); }
    finally { setWorking(false); }
  }

  return <><PageTitle title="현장 검표" description="담당 행사의 입장 QR을 확인합니다."/>
    {!wallet.authenticated ? <div className="panel"><WalletRequired/></div> : <section className="panel stack check-in-panel">
      <label className="field"><span>검표할 행사</span><select value={eventId} disabled={working} onChange={event => { setEventId(event.target.value); receive(""); }}>
        <option value="">행사를 선택해 주세요</option>
        {events.data?.events.map(event => <option key={event.id} value={event.id}>{event.title}</option>)}
      </select></label>
      {events.error && <ErrorBox error={events.error}/>}
      {eventId && permission.data === false && <ErrorBox error="이 행사에 지정된 검표자 지갑을 연결해 주세요."/>}
      {permission.error && <ErrorBox error="검표 권한을 확인할 수 없습니다. 계약 배포와 네트워크를 확인해 주세요."/>}
      {permission.data && <>
        <QrScanner key={eventId} onCode={receive} disabled={working || !!code}/>
        {code && <div className="stack"><Badge tone="blue">QR 읽기 완료</Badge><div className="action-row"><button className="button" disabled={working} onClick={() => void confirm()}>{working ? "체인 확인 중…" : "입장 처리 서명"}</button><button className="button secondary" disabled={working} onClick={() => receive("")}>다시 읽기</button></div></div>}
      </>}
      <div role="status">{accepted && <Badge tone="teal">입장 완료 · 티켓 #{accepted}</Badge>}</div>
      {error && <ErrorBox error={error}/>}
    </section>}
  </>;
}
