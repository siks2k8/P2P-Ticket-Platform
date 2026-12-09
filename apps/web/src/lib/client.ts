"use client";
import { formatEther } from "viem";
export async function api<T>(url: string, data?: unknown): Promise<T> {
  const response = await fetch(`/api/${url}`, { cache: "no-store", ...(data !== undefined ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) } : {}) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "연결에 실패했습니다.");
  return result as T;
}
export const eth = (wei: string | bigint) => formatEther(BigInt(wei));
export const dateLabel = (value: string) => new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Seoul" }).format(new Date(value));
export function friendlyError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (/User rejected|user rejected|denied|rejected the request/i.test(message)) return "지갑에서 요청을 취소했습니다. 다시 시도할 수 있습니다.";
  if (/StaleListing|IncorrectPayment/i.test(message)) return "판매 상태나 가격이 변경되었습니다. 새로고침 후 다시 확인해 주세요.";
  if (/AlreadyUsed/i.test(message)) return "이미 입장 처리된 티켓입니다.";
  if (/AdmissionClosed/i.test(message)) return "지금은 이 행사의 입장 시간이 아니거나 행사가 취소되었습니다.";
  if (/AdmissionExpired/i.test(message)) return "입장 QR이 만료되었습니다. 새 QR을 보여 주세요.";
  if (/InvalidAdmission/i.test(message)) return "입장 QR이 유효하지 않습니다. 현재 티켓 소유자가 새 QR을 만들어 주세요.";
  if (/SaleClosed|InvalidState/i.test(message)) return "현재 행사 또는 티켓 상태에서는 처리할 수 없습니다.";
  if (/NotAuthorized|AccessControlUnauthorizedAccount/i.test(message)) return "이 작업을 처리할 권한이 없습니다.";
  if (/insufficient funds/i.test(message)) return "테스트 ETH 잔액이 부족합니다. 거래 금액과 가스비를 확인해 주세요.";
  return message.split("\n")[0].slice(0, 200);
}
