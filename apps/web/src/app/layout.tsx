import type { Metadata } from "next";
import "@fontsource/noto-sans-kr/400.css";
import "@fontsource/noto-sans-kr/500.css";
import "@fontsource/noto-sans-kr/700.css";
import "./globals.css";
import { Providers } from "@/components/providers";
import { Shell } from "@/components/ui";
export const metadata: Metadata = { title: "TICKET CHAIN · 투명한 티켓 거래", description: "블록체인 기반 P2P 티켓 발급 및 안전 거래 플랫폼. 로컬 테스트 ETH 시제품." };
export default function RootLayout({ children }: { children: React.ReactNode }) { return <html lang="ko"><body><Providers><Shell>{children}</Shell></Providers></body></html>; }
