import Link from "next/link";
import { Empty } from "@/components/ui";
export default function NotFound() { return <div className="panel" style={{ marginTop: 28 }}><Empty title="페이지를 찾을 수 없습니다" description="주소를 확인하거나 행사 목록에서 다시 시작해 주세요."><Link className="button" href="/">행사 둘러보기</Link></Empty></div>; }
