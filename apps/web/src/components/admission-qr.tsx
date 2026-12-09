"use client";

import { useEffect, useState } from "react";
import { bytesToHex } from "viem";
import { encodeAdmission, type Admission } from "@/lib/admission";
import { friendlyError } from "@/lib/client";
import type { EventView, TicketView } from "@ticket-chain/shared";
import { publicChain, useWallet } from "./providers";
import { ErrorBox } from "./ui";

export function AdmissionQr({ ticket, event }: { ticket: TicketView; event?: EventView }) {
  const wallet = useWallet();
  const [qr, setQr] = useState<{ dataUrl: string; expiresAt: number } | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!qr) return;
    const update = () => setSeconds(Math.max(0, Math.ceil((qr.expiresAt - Date.now()) / 1000)));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [qr]);

  async function generate() {
    const config = wallet.config;
    if (!config || !event) return;
    setLoading(true);
    setError("");
    setQr(null);
    try {
      const block = await publicChain.getBlock({ blockTag: "latest", includeTransactions: false });
      const start = BigInt(Math.floor(Date.parse(event.startsAt) / 1000));
      const end = BigInt(Math.floor(Date.parse(event.endsAt) / 1000));
      if (block.timestamp < start || block.timestamp >= end) throw new Error("행사 시작부터 종료 전까지 입장 QR을 만들 수 있습니다.");
      const validity = end - block.timestamp < 120n ? end - block.timestamp : 120n;
      const expiresAt = Date.now() + Number(validity) * 1000;
      const admission: Admission = { ticketId: BigInt(ticket.id), eventId: BigInt(ticket.eventId),
        expiresAt: block.timestamp + validity, nonce: bytesToHex(crypto.getRandomValues(new Uint8Array(16))) };
      const signature = await wallet.signAdmission(admission);
      const { toDataURL } = await import("qrcode");
      const dataUrl = await toDataURL(encodeAdmission(config.chainId, config.address, admission, signature), { width: 320, margin: 4, errorCorrectionLevel: "M" });
      if (Date.now() >= expiresAt) throw new Error("서명하는 동안 입장 QR이 만료되었습니다. 새로 만들어 주세요.");
      setQr({ dataUrl, expiresAt });
    } catch (cause) { setError(friendlyError(cause)); }
    finally { setLoading(false); }
  }

  return <section className="admission-display stack">
    {qr && seconds > 0 && <><img src={qr.dataUrl} width={240} height={240} alt={`티켓 ${ticket.id} 입장 QR`}/><p className="subtle">남은 시간 {seconds}초 · 현장 검표자에게 보여 주세요.</p></>}
    <button className="button secondary small" disabled={loading || !wallet.config} onClick={() => void generate()}>{loading ? "서명 요청 중…" : qr ? "입장 QR 다시 만들기" : "입장 QR 만들기"}</button>
    {error && <ErrorBox error={error}/>}
  </section>;
}
