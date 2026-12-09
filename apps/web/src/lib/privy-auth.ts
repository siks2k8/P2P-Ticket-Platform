import { createPublicKey, verify } from "node:crypto";
import { isAddress } from "viem";

function jsonObject(value: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(value);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid token claims");
  return parsed as Record<string, unknown>;
}

function verifyToken(token: string, appId: string, key: ReturnType<typeof createPublicKey>, now: number) {
  const parts = token.split(".");
  if (token.length > 16_384 || parts.length !== 3 || parts.some(part => !/^[A-Za-z0-9_-]+$/.test(part))) {
    throw new Error("Invalid token format");
  }
  const [header, claims, signature] = parts;
  const { alg, crit } = jsonObject(Buffer.from(header, "base64url").toString("utf8"));
  const bytes = Buffer.from(signature, "base64url");
  if (alg !== "ES256" || crit !== undefined || bytes.length !== 64 ||
      !verify("sha256", Buffer.from(`${header}.${claims}`), { key, dsaEncoding: "ieee-p1363" }, bytes)) {
    throw new Error("Invalid token signature");
  }
  const payload = jsonObject(Buffer.from(claims, "base64url").toString("utf8"));
  const { iss, aud, sub, exp, iat, nbf } = payload;
  if (iss !== "privy.io" || aud !== appId || typeof sub !== "string" || !/^did:privy:[\w-]+$/.test(sub) ||
      typeof exp !== "number" || !Number.isSafeInteger(exp) || exp <= now ||
      typeof iat !== "number" || !Number.isSafeInteger(iat) || iat > now + 30 || iat >= exp ||
      (nbf !== undefined && (typeof nbf !== "number" || !Number.isSafeInteger(nbf) || nbf > now))) {
    throw new Error("Invalid token claims");
  }
  return { payload, sub, exp };
}

export function verifyEmailWallet(
  { accessToken, identityToken, address }: { accessToken: string; identityToken: string; address: string },
  { appId, verificationKey }: { appId: string; verificationKey: string },
  now = Math.floor(Date.now() / 1000),
) {
  const key = createPublicKey(verificationKey.replaceAll("\\n", "\n"));
  if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
    throw new Error("Privy requires a P-256 verification key");
  }
  const access = verifyToken(accessToken, appId, key, now);
  const identity = verifyToken(identityToken, appId, key, now);
  if (!access.payload.sid || typeof access.payload.sid !== "string" || access.sub !== identity.sub ||
      (access.payload.app_client_id !== undefined && access.payload.app_client_id !== "root") ||
      typeof identity.payload.linked_accounts !== "string" || !isAddress(address, { strict: false })) {
    throw new Error("Invalid wallet identity");
  }
  const accounts: unknown = JSON.parse(identity.payload.linked_accounts);
  if (!Array.isArray(accounts)) throw new Error("Invalid linked accounts");
  const normalized = address.toLowerCase();
  const hasEmail = accounts.some(account => account?.type === "email" && typeof account.address === "string");
  // Privy's signed linked_accounts can omit connector_type on embedded wallets.
  const hasWallet = accounts.some(account => account?.type === "wallet" && account.chain_type === "ethereum" &&
    account.wallet_client_type === "privy" && (account.connector_type === "embedded" ||
      (account.connector_type === undefined && typeof account.id === "string" && account.id.length > 0)) &&
    typeof account.address === "string" && account.address.toLowerCase() === normalized);
  if (!hasEmail || !hasWallet) throw new Error("Email wallet is not linked");
  return { subject: access.sub, address: normalized, expiresAt: new Date(Math.min(access.exp, identity.exp) * 1000) };
}
