"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Check, CheckCircle2, CircleAlert, Copy, LoaderCircle, Mail, ShieldCheck, Ticket, Wallet, X } from "lucide-react";
import { shortAddress } from "@ticket-chain/shared";
import { useWallet } from "./providers";
import { api } from "@/lib/client";
import type { OperatorRoles } from "@/lib/operations";

export function Badge({ children, tone = "teal" }: { children: ReactNode; tone?: string }) { return <span className={`badge ${tone}`}>{children}</span>; }
export function PageTitle({ title, description, eyebrow }: { title: string; description: string; eyebrow?: string }) {
  return <div className="page-title">{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h1>{title}</h1><p>{description}</p></div>;
}
export function ErrorBox({ error, retry }: { error: unknown; retry?: () => void }) { return <div className="notice error" role="alert"><CircleAlert size={20}/><div>{error instanceof Error ? error.message : String(error)}{retry && <button className="text-button" onClick={retry}>다시 시도</button>}</div></div>; }
export function Loading() { return <div className="loading" role="status"><LoaderCircle className="spin" size={24}/>불러오는 중입니다.</div>; }
export function Empty({ title, description, children }: { title: string; description: string; children?: ReactNode }) { return <div className="empty"><Ticket size={36} strokeWidth={1.5}/><h3>{title}</h3><p>{description}</p>{children}</div>; }
export function Poster({ title, theme = "orange", small = false }: { title: string; theme?: string; small?: boolean }) { return <div className={`poster ${theme} ${small ? "small" : ""}`} aria-hidden="true"><span className="live">LIVE · 2026</span><strong>{title}</strong><div className="poster-bottom"><span>TICKET CHAIN<br/>VERIFIED ORIGINAL</span><ArrowUpRight size={28}/></div></div>; }
export function TrustNote() { return <div className="trust-note"><ShieldCheck size={24}/><div><strong>거래의 시작부터 끝까지, 확인할 수 있게.</strong><p>모든 결제금은 행사 정산 전까지 스마트 계약에 보관됩니다. 취소 시 각 거래의 결제자가 전액 환불을 청구할 수 있습니다.</p></div></div>; }
export function WalletRequired() {
  const wallet = useWallet();
  return <Empty title="로그인하고 티켓을 확인하세요" description={wallet.emailEnabled ? "이메일로 티켓 지갑을 만들거나 기존 지갑을 연결할 수 있습니다." : "지갑 소유 확인을 위한 로그인 서명은 가스비가 들지 않습니다."}>
    <button className="button" onClick={wallet.openWallet}><Wallet size={17}/>{wallet.emailEnabled ? "로그인" : "지갑 연결하기"}</button>
  </Empty>;
}

function WalletDialog() {
  const wallet = useWallet();
  const dialog = useRef<HTMLDialogElement>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (wallet.walletOpen) dialog.current?.showModal(); else dialog.current?.close(); }, [wallet.walletOpen]);
  useEffect(() => { setCopied(false); }, [wallet.address, wallet.walletOpen]);
  async function copyAddress() {
    if (!wallet.address) return;
    try { await navigator.clipboard.writeText(wallet.address); setCopied(true); }
    catch { setCopied(false); }
  }
  return <dialog className="wallet-dialog" ref={dialog} onCancel={wallet.closeWallet} onClick={e => { if (e.target === e.currentTarget) wallet.closeWallet(); }}>
    <div className="dialog-content"><div className="panel-heading"><h2>{wallet.authenticated ? "내 지갑" : "로그인"}</h2><button className="icon-button" aria-label="지갑 창 닫기" onClick={wallet.closeWallet} disabled={wallet.busy}><X size={20}/></button></div>
      {!wallet.authenticated && wallet.emailEnabled && <button className="wallet-option" disabled={wallet.busy || !wallet.emailReady} onClick={() => void wallet.connectEmail()}><Mail size={20}/><span><strong>이메일로 계속하기</strong><small>첫 가입 시 티켓 지갑을 준비합니다.</small></span><ArrowUpRight size={18}/></button>}
      {wallet.authenticated && wallet.address && <div className="stack"><label className="field"><span>테스트 ETH 수신 주소</span><input value={wallet.address} readOnly onFocus={e => e.currentTarget.select()}/></label><button className="button secondary small" onClick={() => void copyAddress()}><Copy size={15}/>{copied ? "복사했어요" : "주소 복사"}</button></div>}
      <button className="wallet-option" disabled={wallet.busy} onClick={() => void wallet.connect("injected")}><Wallet size={20}/><span><strong>브라우저 지갑</strong><small>MetaMask 등 설치된 지갑</small></span><ArrowUpRight size={18}/></button>
      {wallet.connectors.some(c => c.id.startsWith("local-")) && <><div className="divider-label">로컬 개발용 지갑 · 테스트 ETH 전용</div>{wallet.connectors.filter(c => c.id.startsWith("local-")).map(c => <button key={c.id} className="wallet-option" disabled={wallet.busy} onClick={() => void wallet.connect(c.id)}><span className="wallet-dot"/><span><strong>{c.name}</strong><small>공개된 테스트 계정 · 실제 자산 사용 금지</small></span><ArrowUpRight size={18}/></button>)}</>}
      {wallet.address && !wallet.authenticated && <button className="button full" disabled={wallet.busy} onClick={() => void wallet.login()}>연결된 지갑으로 로그인</button>}
      {wallet.authenticated && <button className="button secondary full" disabled={wallet.busy} onClick={() => void wallet.logout()}>로그아웃 및 연결 해제</button>}
      {wallet.busy && <p className="inline-status"><LoaderCircle size={16} className="spin"/>지갑 연결과 서명을 확인하고 있습니다.</p>}
      {wallet.authError && <ErrorBox error={wallet.authError}/>}
    </div>
  </dialog>;
}
export function TransactionNotice({ inline = false }: { inline?: boolean }) {
  const { tx, clearTx } = useWallet();
  if (tx.phase === "idle") return null;
  return <div className={`${inline ? "" : "transaction-toast"} notice ${tx.phase === "error" ? "error" : ""}`} role="status" aria-live="polite">
    {tx.phase === "signing" || tx.phase === "pending" ? <LoaderCircle size={20} className="spin"/> : tx.phase === "error" ? <CircleAlert size={20}/> : <CheckCircle2 size={20}/>}
    <div><strong>{tx.phase === "signing" ? "지갑 서명을 확인해 주세요" : tx.phase === "pending" ? "블록체인에서 처리 중입니다" : tx.phase === "confirmed" ? "블록체인 거래가 확정되었습니다" : "처리하지 못했습니다"}</strong>
      <p>{tx.phase === "error" ? tx.message : tx.phase === "confirmed" ? tx.synced ? "화면의 조회 데이터까지 갱신했습니다." : "체인 확정 완료 · 조회 데이터 갱신을 기다리고 있습니다." : "창을 유지한 채 거래 상태를 확인할 수 있습니다."}</p>
      {tx.hash && <button className="hash-button" title={tx.hash} onClick={() => void navigator.clipboard.writeText(tx.hash!)}>{shortAddress(tx.hash)}<Copy size={13}/></button>}
    </div>{!["pending", "signing"].includes(tx.phase) && <button className="icon-button" aria-label="거래 알림 닫기" onClick={clearTx}><X size={16}/></button>}
  </div>;
}
export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const wallet = useWallet();
  const roles = useQuery({ queryKey: ["private", "roles", wallet.address], queryFn: () => api<OperatorRoles>("ops/roles"), enabled: wallet.authenticated });
  const links = [["/", "행사"], ["/tickets", "내 티켓"], ["/transactions", "거래 내역"], ["/help", "이용 안내"]];
  if (wallet.authenticated && (roles.data?.admin || roles.data?.organizer)) links.push(["/admin", "행사 관리"]);
  return <div className="app-shell">
    <a href="#main-content" className="skip-link">본문 바로가기</a>
    <header className="header"><Link href="/" className="brand"><span className="brand-mark"><Ticket size={20}/></span>TICKET CHAIN</Link><nav aria-label="주 메뉴">{links.map(([href, title]) => <Link key={href} href={href} className={(href === "/" ? pathname === "/" || pathname.startsWith("/events") : pathname.startsWith(href)) ? "active" : ""}>{title}</Link>)}</nav><button className="button wallet-button" onClick={wallet.openWallet}><Wallet size={16}/>{wallet.authenticated && wallet.address ? shortAddress(wallet.address) : "지갑 연결"}{wallet.authenticated && <span className="connected-dot"/>}</button></header>
    <div className="environment"><span className="tiny-dot"/>{wallet.config?.chainId === 11155111 ? "SEPOLIA TESTNET" : "LOCAL TESTNET"} <span className="environment-divider"/>테스트 ETH 전용 · 실제 결제가 아닙니다</div>
    <main id="main-content">{children}</main>
    <footer><span>© 2026 TICKET CHAIN</span><span><ShieldCheck size={14}/>소유권은 체인으로, 거래는 투명하게.</span><Link href="/help">수수료·취소·정산 정책<ArrowUpRight size={13}/></Link><Link href="/check-in">현장 검표<ArrowUpRight size={13}/></Link></footer>
    <WalletDialog/><TransactionNotice/>
  </div>;
}
