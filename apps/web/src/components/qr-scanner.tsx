"use client";

import { useEffect, useRef, useState } from "react";
import { friendlyError } from "@/lib/client";
import { ErrorBox } from "./ui";

export function QrScanner({ onCode, disabled }: { onCode: (code: string) => void; disabled: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!active || disabled) return;
    const element = video.current;
    if (!element) return;
    let stream: MediaStream | undefined;
    let frame = 0;
    let cancelled = false;
    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("카메라를 사용하려면 HTTPS로 접속해 주세요.");
      const { default: decode } = await import("jsqr");
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      if (cancelled) { stream.getTracks().forEach(track => track.stop()); return; }
      if (!element) return;
      element.srcObject = stream;
      await element.play();
      if (cancelled) return;
      const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("이 브라우저에서 QR 이미지를 읽을 수 없습니다.");
      let last = 0;
      function scan(now: number) {
        if (!element || !ctx || cancelled) return;
        if (element.videoWidth && now - last >= 180) {
          last = now;
          const scale = Math.min(1, 760 / Math.max(element.videoWidth, element.videoHeight));
          ctx.canvas.width = Math.round(element.videoWidth * scale);
          ctx.canvas.height = Math.round(element.videoHeight * scale);
          ctx.drawImage(element, 0, 0, ctx.canvas.width, ctx.canvas.height);
          const pixels = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
          const result = decode(pixels.data, pixels.width, pixels.height, { inversionAttempts: "dontInvert" });
          if (result?.data) { setActive(false); onCode(result.data); return; }
        }
        frame = requestAnimationFrame(scan);
      }
      frame = requestAnimationFrame(scan);
    }
    void start().catch(cause => { if (!cancelled) { setError(friendlyError(cause)); setActive(false); } });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach(track => track.stop());
      element.srcObject = null;
    };
  }, [active, disabled, onCode]);

  async function readImage(file: File | undefined) {
    if (!file) return;
    setError("");
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error("10MB 이하의 QR 사진을 선택해 주세요.");
      const { default: decode } = await import("jsqr");
      const image = await createImageBitmap(file);
      try {
        const canvas = document.createElement("canvas");
        const scale = Math.min(1, 1200 / Math.max(image.width, image.height));
        canvas.width = Math.round(image.width * scale);
        canvas.height = Math.round(image.height * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("사진을 읽을 수 없습니다.");
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const result = decode(pixels.data, pixels.width, pixels.height);
        if (!result?.data) throw new Error("사진에서 QR을 찾을 수 없습니다.");
        setActive(false);
        onCode(result.data);
      } finally { image.close(); }
    } catch (cause) { setError(friendlyError(cause)); }
  }

  return <div className="stack">
    <button className="button secondary" disabled={disabled} onClick={() => { setError(""); setActive(!active); }}>{active ? "카메라 끄기" : "카메라로 스캔"}</button>
    {active && <video className="scan-preview" ref={video} muted playsInline aria-label="검표 카메라"/>}
    <label className="field"><span>QR 사진으로 읽기</span><input type="file" accept="image/*" disabled={disabled} onChange={event => { void readImage(event.target.files?.[0]); event.currentTarget.value = ""; }}/></label>
    {error && <ErrorBox error={error}/>}
  </div>;
}
