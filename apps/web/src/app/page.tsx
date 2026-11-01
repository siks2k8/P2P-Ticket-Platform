"use client";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, MapPin, Search } from "lucide-react";
import type { EventView } from "@ticket-chain/shared";
import { api, dateLabel, eth } from "@/lib/client";
import { Badge, Empty, ErrorBox, Loading, PageTitle, Poster, TrustNote } from "@/components/ui";

export default function EventsPage() {
  const result = useQuery({ queryKey: ["events"], queryFn: () => api<{ events: EventView[] }>("events"), refetchInterval: 5000 });
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("전체");
  const events = result.data?.events.filter(e => (category === "전체" || e.category === category) && `${e.title} ${e.location}`.toLowerCase().includes(search.toLowerCase()));
  return <>
    <PageTitle eyebrow="DISCOVER YOUR NEXT MOMENT" title="검증 가능한 티켓을 찾아보세요" description="발급 이력과 현재 소유권을 확인하고 안전하게 거래합니다."/>
    <form className="search-form" onSubmit={e => { e.preventDefault(); setSearch(input.trim()); }}><label className="field"><span>행사 검색</span><div className="input-icon"><Search size={18}/><input value={input} onChange={e => setInput(e.target.value)} placeholder="행사명 또는 지역을 검색하세요"/></div></label><button className="button" type="submit">검색</button></form>
    <div className="filters" aria-label="행사 종류">{["전체", "공연", "전시", "지역행사"].map(c => <button key={c} className="filter" aria-pressed={category === c} onClick={() => setCategory(c)}>{c}</button>)}</div>
    {result.isLoading ? <Loading/> : result.error ? <ErrorBox error={result.error} retry={() => void result.refetch()}/> : events?.length ? <div className="events-grid">{events.map(event => <Link href={`/events/${event.id}`} key={event.id} className="event-card" aria-label={`${event.title} 상세 보기`}>
      <Poster title={event.posterTitle} theme={event.theme} small/>
      <div className="event-card-content"><div><Badge tone={event.theme === "pink" ? "blue" : event.theme}>{event.category}</Badge></div><h2>{event.title}</h2><p>{dateLabel(event.startsAt)} · KST</p><p className="inline-status"><MapPin size={12}/>{event.location}</p><div className="card-bottom"><span className="price">{event.available ? `${eth(event.price)} ETH` : event.state === 1 ? "행사 취소" : "판매 종료"}{event.available > 0 && <small>부터</small>}</span><span className="inline-status">{event.available}매<ArrowUpRight size={14}/></span></div></div>
    </Link>)}</div> : <div className="panel" style={{ marginBottom: 28 }}><Empty title="검색 결과가 없습니다" description="다른 검색어나 행사 종류를 선택해 보세요."/></div>}
    <TrustNote/>
  </>;
}
