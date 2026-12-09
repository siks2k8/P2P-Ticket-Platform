import { keccak256, toHex } from "viem";

export const ADMIN_ROLE = `0x${"0".repeat(64)}` as const;
export const ORGANIZER_ROLE = keccak256(toHex("ORGANIZER_ROLE"));
export type OperatorRoles = { admin: boolean; organizer: boolean };

export const POSTER_MIME_TYPES = ["image/png", "image/jpeg", "application/pdf"] as const;
export const MAX_POSTER_BYTES = 5 * 1024 * 1024;
export type PosterDraft = {
  title: string | null;
  location: string | null;
  startsAtKst: string | null;
  evidence: { title: string | null; location: string | null; startsAt: string | null };
};

export function posterDateToLocal(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(`${value}:00+09:00`);
  if (!Number.isFinite(date.getTime())) return null;
  if (new Date(date.getTime() + 9 * 3_600_000).toISOString().slice(0, 16) !== value) return null;
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
