import { generateKeyPairSync, sign } from "node:crypto";
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { verifyEmailWallet } from "../../apps/web/src/lib/privy-auth.js";

const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const settings = { appId: "test-ticket-app", verificationKey: keys.publicKey.export({ type: "spki", format: "pem" }).toString() };
const now = 1_800_000_000;
const address = "0x1234567890abcdef1234567890abcdef12345678";
const claims = { iss: "privy.io", aud: settings.appId, sub: "did:privy:alice", iat: now - 30, exp: now + 120 };
const accounts = [
  { type: "email", address: "ticket@example.test" },
  { type: "wallet", address, id: "test-wallet", wallet_client_type: "privy", chain_type: "ethereum" },
];

function token(payload: object, key = keys.privateKey) {
  const header = Buffer.from(JSON.stringify({ alg: "ES256", typ: "JWT" })).toString("base64url");
  const input = `${header}.${Buffer.from(JSON.stringify(payload)).toString("base64url")}`;
  const signature = sign("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" });
  return `${input}.${signature.toString("base64url")}`;
}

const credentials = {
  accessToken: token({ ...claims, sid: "session", exp: now + 60 }),
  identityToken: token({ ...claims, linked_accounts: JSON.stringify(accounts) }),
  address,
};

test("verified email and embedded wallet are bound to the provider subject and shorter expiry", () => {
  const upper = `0x${address.slice(2).toUpperCase()}`;
  assert.deepEqual(verifyEmailWallet({ ...credentials, address: upper }, settings, now), {
    subject: "did:privy:alice", address, expiresAt: new Date((now + 60) * 1000),
  });
});

test("rejects tokens signed by a different key, issued for another app or session client, or expired", () => {
  const otherKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;
  const tokens = [
    token({ ...claims, sid: "session" }, otherKey),
    token({ ...claims, sid: "session", aud: "another-app" }),
    token({ ...claims, sid: "session", app_client_id: "another-client" }),
    token({ ...claims, sid: "session", exp: now }),
  ];
  for (const accessToken of tokens) {
    assert.throws(() => verifyEmailWallet({ ...credentials, accessToken }, settings, now));
  }
});

test("rejects mismatched identities and a wallet missing the verified email or embedded link", () => {
  const identities = [
    { ...claims, sub: "did:privy:bob", linked_accounts: JSON.stringify(accounts) },
    { ...claims, linked_accounts: JSON.stringify(accounts.slice(1)) },
    { ...claims, linked_accounts: JSON.stringify([accounts[0], { ...accounts[1], id: undefined }]) },
    { ...claims, linked_accounts: JSON.stringify([accounts[0], { ...accounts[1], connector_type: "injected" }]) },
  ];
  for (const identity of identities) {
    assert.throws(() => verifyEmailWallet({ ...credentials, identityToken: token(identity) }, settings, now));
  }
  const unlinkedAddress = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  assert.throws(() => verifyEmailWallet({ ...credentials, address: unlinkedAddress }, settings, now));
});
