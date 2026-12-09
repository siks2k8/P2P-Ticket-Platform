"use client";

import { useEffect, useState } from "react";
import { friendlyError } from "@/lib/client";
import { MAX_POSTER_BYTES, POSTER_MIME_TYPES, type PosterDraft } from "@/lib/operations";
import { ErrorBox } from "./ui";

export function PosterImport({ disabled, onDraft }: { disabled: boolean; onDraft: (draft: PosterDraft) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [draft, setDraft] = useState<PosterDraft | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!file) { setPreview(""); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function extract() {
    if (!file || working) return;
    setWorking(true);
    setError("");
    setDraft(null);
    try {
      if (file.size > MAX_POSTER_BYTES) throw new Error("포스터는 5MB까지 올릴 수 있습니다.");
      const response = await fetch("/api/ops/poster", { method: "POST", headers: { "content-type": file.type }, body: file });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "포스터를 읽지 못했습니다.");
      setDraft(result as PosterDraft);
      onDraft(result as PosterDraft);
    } catch (cause) { setError(friendlyError(cause)); }
    finally { setWorking(false); }
  }

  return <div className="notice neutral stack">
    <label className="field"><span>포스터에서 가져오기</span><input type="file" accept={POSTER_MIME_TYPES.join(",")} disabled={disabled || working} onChange={event => { setFile(event.target.files?.[0] ?? null); setDraft(null); setError(""); }}/></label>
    <p className="subtle">공개 행사 포스터 1장 · PNG, JPEG, PDF · 최대 5MB</p>
    {file && preview && (file.type.startsWith("image/") ? <img className="poster-preview" src={preview} alt="등록할 행사 포스터"/> : <a href={preview} target="_blank" rel="noopener noreferrer">{file.name} 열기</a>)}
    <button type="button" className="button secondary small" disabled={disabled || working || !file} onClick={() => void extract()}>{working ? "포스터 읽는 중…" : "포스터 읽기"}</button>
    {draft && <dl className="stack poster-evidence" aria-label="포스터에서 읽은 정보">
      <div><dt>행사명 근거</dt><dd>{draft.title ? draft.evidence.title : "직접 입력해 주세요"}</dd></div>
      <div><dt>장소 근거</dt><dd>{draft.location ? draft.evidence.location : "직접 입력해 주세요"}</dd></div>
      <div><dt>시작 시각 (KST)</dt><dd>{draft.startsAtKst ? `${draft.startsAtKst.replace("T", " ")} · ${draft.evidence.startsAt}` : "포스터를 확인해 직접 입력해 주세요"}</dd></div>
    </dl>}
    {error && <ErrorBox error={error}/>}
  </div>;
}
