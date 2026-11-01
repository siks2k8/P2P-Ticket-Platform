import { Checkout } from "@/components/checkout";
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ticket?: string }> }) { return <Checkout id={(await params).id} ticketId={(await searchParams).ticket ?? ""}/>; }
