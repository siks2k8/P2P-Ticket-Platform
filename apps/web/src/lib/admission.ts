import { isAddress, isHex, type Address, type Hex } from "viem";

export const admissionTypes = {
  Admission: [
    { name: "eventId", type: "uint256" },
    { name: "ticketId", type: "uint256" },
    { name: "expiresAt", type: "uint64" },
    { name: "nonce", type: "bytes16" },
  ],
} as const;

export type Admission = { eventId: bigint; ticketId: bigint; expiresAt: bigint; nonce: Hex };

export function admissionTypedData(chainId: number, verifyingContract: Address, message: Admission) {
  return {
    domain: { name: "Ticket Chain Admission", version: "1", chainId, verifyingContract },
    types: admissionTypes,
    primaryType: "Admission" as const,
    message,
  };
}

export function encodeAdmission(chainId: number, address: Address, admission: Admission, signature: Hex) {
  const { eventId, ticketId, expiresAt, nonce } = admission;
  return ["TC1", chainId, address, eventId, ticketId, expiresAt, nonce, signature].join(":");
}

export function readAdmission(code: string, chainId: number, address: Address) {
  const [version, chain, contract, eventId, ticketId, expiresAt, nonce, signature, ...rest] = code.trim().split(":");
  if (code.length > 600 || rest.length || version !== "TC1" || !isAddress(contract ?? "", { strict: false }) ||
    ![eventId, ticketId, expiresAt].every(value => /^\d{1,15}$/.test(value ?? "")) ||
    !isHex(nonce ?? "") || nonce.length !== 34 || !isHex(signature ?? "") || !/^0x[0-9a-f]{128,512}$/i.test(signature) || signature.length % 2) {
    throw new Error("티켓 입장 QR을 확인해 주세요.");
  }
  if (chain !== String(chainId) || contract.toLowerCase() !== address.toLowerCase()) {
    throw new Error("이 배포 환경에서 발급한 입장 QR이 아닙니다.");
  }
  return { eventId: BigInt(eventId), ticketId: BigInt(ticketId), expiresAt: BigInt(expiresAt), nonce: nonce as Hex, signature: signature as Hex };
}
