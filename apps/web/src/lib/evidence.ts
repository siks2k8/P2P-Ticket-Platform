export type EvidenceItem = {
  id: string;
  label: string;
  value: string;
  detail: string;
  tone: "teal" | "orange" | "red" | "gray";
};

export type EvidenceSnapshot = {
  block: string;
  items: EvidenceItem[];
};

export type PurchaseVerification = EvidenceSnapshot & { available: boolean };
export type EvidenceExplanation = { fingerprint: string; highlights: string[] };

export const evidenceFingerprint = (items: EvidenceItem[]) => JSON.stringify(items);
