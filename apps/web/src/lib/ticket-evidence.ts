import "server-only";
import { BaseError, ContractFunctionRevertedError, formatEther, zeroAddress } from "viem";
import { ticketAbi } from "@ticket-chain/shared/abi";
import { ApiError, chain, deployment } from "./server";
import type { EvidenceItem, EvidenceSnapshot, PurchaseVerification } from "./evidence";

async function snapshot() {
  const { address } = deployment();
  const block = await chain.getBlock({ blockTag: "latest" });
  return { block, read: { address, abi: ticketAbi, blockNumber: block.number } };
}

type SnapshotRead = Awaited<ReturnType<typeof snapshot>>["read"];

async function readOwner(read: SnapshotRead, ticketId: bigint) {
  try {
    return (await chain.readContract({ ...read, functionName: "ownerOf", args: [ticketId] })).toLowerCase();
  } catch (error) {
    const revert = error instanceof BaseError ? error.walk(cause => cause instanceof ContractFunctionRevertedError) : undefined;
    if (revert instanceof ContractFunctionRevertedError && revert.data?.errorName === "ERC721NonexistentToken") return null;
    throw error;
  }
}

function verificationItem(id: string, label: string, pass: boolean, yes: [string, string], no: [string, string]): EvidenceItem {
  const [value, detail] = pass ? yes : no;
  return { id, label, value, detail, tone: pass ? "teal" : "red" };
}

export async function verifyPurchase(input: { eventId: bigint; ticketId: bigint; listingId: bigint; expectedPrice: bigint; buyer: string }): Promise<PurchaseVerification> {
  const { eventId, ticketId, listingId, expectedPrice, buyer } = input;
  const { block, read } = await snapshot();
  const [event, ticket, listing, activeListing, owner] = await Promise.all([
    chain.readContract({ ...read, functionName: "eventInfo", args: [eventId] }),
    chain.readContract({ ...read, functionName: "ticketInfo", args: [ticketId] }),
    chain.readContract({ ...read, functionName: "listings", args: [listingId] }),
    chain.readContract({ ...read, functionName: "activeListing", args: [ticketId] }),
    readOwner(read, ticketId),
  ]);

  const issued = event[0] !== zeroAddress && ticket[0] === eventId;
  const sellerOwnsTicket = issued && listing[0] === ticketId && owner === listing[1].toLowerCase();
  const unused = issued && owner !== null && !ticket[1];
  const sameListing = issued && listing[0] === ticketId && listing[3] && activeListing === listingId;
  const samePrice = sameListing && listing[2] === expectedPrice;
  const saleOpen = issued && event[5] === 0 && block.timestamp < event[1];
  const ownTicket = owner === buyer;
  const items = [
    verificationItem("issuance", "행사 발급 기록", issued,
      ["확인", "이 티켓은 현재 구매 화면의 행사에 발급된 기록이 있습니다."],
      ["불일치", "이 행사에 발급된 티켓인지 확인할 수 없습니다."]),
    verificationItem("owner", "판매자 소유권", sellerOwnsTicket,
      ["일치", "판매 등록에 기록된 판매자와 티켓의 현재 소유자 주소가 일치합니다."],
      ["불일치", "현재 소유자와 판매 등록 정보를 일치하는 상태로 확인할 수 없습니다."]),
    verificationItem("admission", "입장 사용 여부", unused,
      ["미사용", "체인에서 이 티켓의 사용 상태를 확인한 결과 아직 입장에 사용되지 않았습니다."],
      ticket[1] ? ["입장 완료", "이미 입장에 사용된 티켓입니다."] : ["확인 불가", "현재 사용할 수 있는 티켓인지 확인할 수 없습니다."]),
    verificationItem("listing", "판매 등록과 가격", samePrice && !ownTicket,
      ["일치", "현재 판매 등록이 유효하고 체인에 기록된 가격이 화면의 구매가와 같습니다."],
      ownTicket ? ["본인 티켓", "현재 연결된 지갑이 소유한 티켓입니다."]
        : sameListing ? ["가격 변경", "체인에 등록된 가격이 바뀌었습니다. 구매 화면에서 새 가격을 확인해 주세요."]
          : ["등록 종료", "이 판매 등록은 더 이상 유효하지 않습니다."]),
    verificationItem("window", "행사 판매 상태", saleOpen,
      ["판매 중", "행사가 활성 상태이며 체인 시각 기준으로 판매 기간이 남아 있습니다."],
      event[5] === 1 ? ["행사 취소", "행사가 취소되어 구매할 수 없습니다."] : ["판매 불가", "현재 행사 상태 또는 판매 마감 시각으로 인해 구매할 수 없습니다."]),
  ];

  return { block: block.number.toString(), items, available: items.every(item => item.tone === "teal") };
}

export async function readTradeTimeline(tradeId: bigint, address: string): Promise<EvidenceSnapshot> {
  const { block, read } = await snapshot();
  const [ticketId, eventId, buyer, seller, gross, , status] = await chain.readContract({
    ...read, functionName: "trades", args: [tradeId],
  });
  if (ticketId === 0n || (buyer.toLowerCase() !== address && seller.toLowerCase() !== address)) {
    throw new ApiError(404, "내 거래 기록에서 이 거래를 찾을 수 없습니다.");
  }

  const [event, ticket, owner] = await Promise.all([
    chain.readContract({ ...read, functionName: "eventInfo", args: [eventId] }),
    chain.readContract({ ...read, functionName: "ticketInfo", args: [ticketId] }),
    readOwner(read, ticketId),
  ]);
  const paymentState = status === 1 ? "환불금 배분 완료"
    : status === 2 ? "정산금 배분 완료"
      : event[5] === 1 ? "환불 청구 가능"
        : event[5] === 2 ? "정산 청구 가능" : "대금 예치 중";
  const paymentDetail = status === 1 ? "이 거래의 결제금이 구매자의 인출 가능 잔액으로 배분되었습니다."
    : status === 2 ? "판매자 몫과 수수료가 각각 인출 가능 잔액으로 배분되었습니다."
      : event[5] === 1 ? "행사가 취소되어 이 거래의 구매자가 환불을 청구할 수 있습니다."
        : event[5] === 2 ? "행사 정산이 확정되어 이 거래의 판매자가 정산을 청구할 수 있습니다."
          : "구매가 체인에서 확정되었고 결제금은 스마트 컨트랙트에 보관 중입니다.";
  const ownership = owner === null
    ? { value: "티켓 무효", detail: "구매 시 소유권이 이전되었으며, 현재 이 티켓은 무효화되어 소유자가 없습니다." }
    : owner === buyer.toLowerCase()
      ? { value: "이 거래의 구매자 보유", detail: "이 거래에서 티켓 소유권이 이전되었고, 구매자는 현재도 티켓을 가지고 있습니다." }
      : { value: "이후 소유권 변경", detail: "이 거래에서 티켓 소유권이 이전되었고, 현재는 다른 지갑이 티켓을 보유하고 있습니다." };
  const admission = ticket[1]
    ? { value: "입장 완료", detail: "검표 거래가 확정되어 이 티켓에 사용 완료 상태가 기록되어 있습니다.", tone: "teal" as const }
    : owner === null || event[5] === 1
      ? { value: "입장 불가", detail: "티켓이 무효화되었거나 행사가 취소되었습니다.", tone: "red" as const }
      : { value: "미사용", detail: "이 티켓에는 현재 입장 완료 기록이 없습니다.", tone: "gray" as const };

  return {
    block: block.number.toString(),
    items: [
      { id: "payment", label: "결제·대금", value: `${formatEther(gross)} ETH · ${paymentState}`, detail: paymentDetail, tone: status === 0 ? "orange" : "teal" },
      { id: "ownership", label: "소유권 이전", ...ownership, tone: owner === null ? "red" : "teal" },
      { id: "admission", label: "검표 상태", ...admission },
    ],
  };
}
