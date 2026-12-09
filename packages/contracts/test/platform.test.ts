import { test } from "node:test";
import assert from "node:assert/strict";
import { createPublicClient, createWalletClient, http, keccak256, parseEther, toHex, type Abi, type Address } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { hardhat } from "viem/chains";
import { compile } from "../scripts/compile.js";
const artifact = compile();
const abi = artifact.abi as Abi;
const transport = http(process.env.TEST_RPC ?? "http://127.0.0.1:18545");
const chain = createPublicClient({ chain: hardhat, transport });
const wallets = [0, 1, 2, 3].map(addressIndex => createWalletClient({ chain: hardhat, transport, account: mnemonicToAccount("test test test test test test test test test test test junk", { addressIndex }) }));
const [admin, alice, bob, treasury] = wallets;

async function fixture(price = parseEther("0.01")) {
  const hash = await admin.deployContract({ ...artifact, args: [admin.account.address, treasury.account.address] });
  const receipt = await chain.waitForTransactionReceipt({ hash });
  const address = receipt.contractAddress!;
  const now = (await chain.getBlock()).timestamp;
  const settlement = now + 100000n;
  const write = async (actor: typeof admin, functionName: string, args: unknown[] = [], value = 0n) => {
    const hash = await actor.writeContract({ address, abi, functionName, args, value });
    const receipt = await chain.waitForTransactionReceipt({ hash });
    assert.equal(receipt.status, "success");
    return receipt;
  };
  const read = async <T>(functionName: string, args: unknown[] = []) => await chain.readContract({ address, abi, functionName, args }) as T;
  const reject = async (actor: typeof admin, functionName: string, args: unknown[] = [], value = 0n) => {
    await assert.rejects(chain.simulateContract({ address, abi, functionName, args, account: actor.account, value }));
  };
  await write(admin, "createEvent", [now + 3600n, now + 4000n, now + 4400n, settlement]);
  await write(admin, "issueTicket", [1n, price]);
  const invariant = async () => assert.equal(await chain.getBalance({ address }), await read<bigint>("totalEscrow") + await read<bigint>("totalCredits"));
  return { address, write, read, reject, invariant, price, settlement, startsAt: now + 4000n, saleEndsAt: now + 3600n };
}

test("initial purchase moves ownership and escrows only the displayed price", async () => {
  const f = await fixture();
  const sellerBalance = await chain.getBalance({ address: admin.account.address });
  await f.write(alice, "buy", [1n, f.price], f.price);
  assert.equal((await f.read<Address>("ownerOf", [1n])).toLowerCase(), alice.account.address.toLowerCase());
  assert.equal(await f.read("totalEscrow"), f.price);
  assert.equal(await f.read("credits", [admin.account.address]), 0n);
  assert.equal(await chain.getBalance({ address: admin.account.address }), sellerBalance);
  const trade = await f.read<readonly unknown[]>("trades", [1n]);
  assert.equal(trade[4], f.price);
  assert.equal(trade[5], f.price * 25n / 10000n);
  await f.invariant();
});

test("permissions, exact payment, self-purchase, and direct NFT transfers are enforced", async () => {
  const f = await fixture();
  await f.reject(alice, "issueTicket", [1n, f.price]);
  await f.reject(alice, "cancelEvent", [1n]);
  await f.reject(alice, "buy", [1n, f.price], f.price - 1n);
  await f.reject(alice, "buy", [1n, f.price], f.price + 1n);
  await f.reject(admin, "buy", [1n, f.price], f.price);
  await f.reject(admin, "transferFrom", [admin.account.address, alice.account.address, 1n]);
  await f.reject(admin, "safeTransferFrom", [admin.account.address, alice.account.address, 1n]);
  await f.reject(admin, "approve", [alice.account.address, 1n]);
  await f.reject(alice, "claimRefund", [99n]);
  await f.invariant();
});

test("two simultaneous buyers cannot both acquire the same listing", async () => {
  const f = await fixture();
  const results = await Promise.allSettled([alice, bob].map(actor => actor.writeContract({ address: f.address, abi, functionName: "buy", args: [1n, f.price], value: f.price, gas: 500000n }).then(hash => chain.waitForTransactionReceipt({ hash })).then(receipt => { if (receipt.status !== "success") throw new Error("reverted"); return receipt; })));
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(await f.read("tradeCount"), 1n);
  assert.equal(await f.read("totalEscrow"), f.price);
  await f.invariant();
});

test("free resale price, cancellation, and stale listing rejection", async () => {
  const f = await fixture();
  await f.write(alice, "buy", [1n, f.price], f.price);
  await f.write(alice, "listForResale", [1n, parseEther("2")]);
  await f.reject(bob, "cancelListing", [2n]);
  await f.write(alice, "cancelListing", [2n]);
  await f.reject(bob, "buy", [2n, parseEther("2")], parseEther("2"));
  await f.write(alice, "listForResale", [1n, 12345n]);
  await f.reject(bob, "buy", [3n, 12344n], 12344n);
  await f.write(bob, "buy", [3n, 12345n], 12345n);
  assert.equal((await f.read<Address>("ownerOf", [1n])).toLowerCase(), bob.account.address.toLowerCase());
  assert.equal(await f.read("totalEscrow"), f.price + 12345n);
  await f.invariant();
});

test("event cancellation refunds every original payer once, even a previous owner", async () => {
  const f = await fixture();
  const resale = parseEther("0.02");
  await f.write(alice, "buy", [1n, f.price], f.price);
  await f.write(alice, "listForResale", [1n, resale]);
  await f.write(bob, "buy", [2n, resale], resale);
  await f.reject(alice, "withdraw");
  await f.write(admin, "cancelEvent", [1n]);
  await f.reject(bob, "listForResale", [1n, resale]);
  await f.reject(bob, "claimRefund", [1n]);
  await f.write(alice, "claimRefund", [1n]);
  await f.reject(alice, "claimRefund", [1n]);
  await f.write(bob, "claimRefund", [2n]);
  assert.equal(await f.read("credits", [alice.account.address]), f.price);
  assert.equal(await f.read("credits", [bob.account.address]), resale);
  assert.equal(await f.read("credits", [treasury.account.address]), 0n);
  const before = await chain.getBalance({ address: alice.account.address });
  const receipt = await f.write(alice, "withdraw");
  const after = await chain.getBalance({ address: alice.account.address });
  assert.equal(after - before + receipt.gasUsed * receipt.effectiveGasPrice, f.price);
  await f.reject(alice, "withdraw");
  await f.reject(admin, "settleEvent", [1n]);
  await f.invariant();
});

test("settlement requires time and admin confirmation, then deducts seller fee", async () => {
  const f = await fixture();
  const resale = parseEther("0.025");
  await f.write(alice, "buy", [1n, f.price], f.price);
  await f.write(alice, "listForResale", [1n, resale]);
  await f.write(bob, "buy", [2n, resale], resale);
  await f.reject(admin, "settleEvent", [1n]);
  await f.reject(alice, "claimSettlement", [2n]);
  await chain.request({ method: "evm_setNextBlockTimestamp" as never, params: [Number(f.settlement)] as never });
  await chain.request({ method: "evm_mine" as never });
  await f.reject(alice, "settleEvent", [1n]);
  await f.write(admin, "settleEvent", [1n]);
  await f.reject(admin, "cancelEvent", [1n]);
  await f.reject(alice, "claimRefund", [1n]);
  await f.write(admin, "claimSettlement", [1n]);
  await f.write(alice, "claimSettlement", [2n]);
  assert.equal(await f.read("credits", [admin.account.address]), f.price - f.price * 25n / 10000n);
  assert.equal(await f.read("credits", [alice.account.address]), resale - resale * 25n / 10000n);
  assert.equal(await f.read("credits", [treasury.account.address]), (f.price + resale) * 25n / 10000n);
  assert.equal(await f.read("totalEscrow"), 0n);
  await f.reject(alice, "claimSettlement", [2n]);
  await f.invariant();
});

test("fee integer boundaries preserve every wei and all liabilities", async () => {
  for (const price of [1n, 399n, 400n, 10001n]) {
    const f = await fixture(price);
    await f.write(alice, "buy", [1n, price], price);
    const trade = await f.read<readonly unknown[]>("trades", [1n]);
    assert.equal(trade[5], price * 25n / 10000n);
    await chain.request({ method: "evm_setNextBlockTimestamp" as never, params: [Number(f.settlement)] as never });
    await chain.request({ method: "evm_mine" as never });
    await f.write(admin, "settleEvent", [1n]);
    await f.write(admin, "claimSettlement", [1n]);
    assert.equal(await f.read("totalCredits"), price);
    await f.invariant();
  }
});

test("general refund voids the ticket, cancels its listing, and credits the buyer once", async () => {
  const f = await fixture();
  await f.write(alice, "buy", [1n, f.price], f.price);
  await f.write(alice, "listForResale", [1n, f.price * 2n]);
  assert.equal(await f.read("canRefundPurchase", [1n, alice.account.address]), true);
  await f.reject(bob, "refundPurchase", [1n]);
  await f.write(alice, "refundPurchase", [1n]);
  assert.equal(await f.read("activeListing", [1n]), 0n);
  assert.equal(await f.read("credits", [alice.account.address]), f.price);
  await assert.rejects(f.read("ownerOf", [1n]));
  await f.reject(bob, "buy", [2n, f.price * 2n], f.price * 2n);
  await f.write(admin, "cancelEvent", [1n]);
  await f.reject(alice, "claimRefund", [1n]);
  await f.reject(alice, "refundPurchase", [1n]);
  await f.invariant();
});

test("resold tickets and purchases after the sale deadline fail general refund eligibility", async () => {
  const f = await fixture();
  await f.write(alice, "buy", [1n, f.price], f.price);
  await f.write(alice, "listForResale", [1n, f.price]);
  await f.write(bob, "buy", [2n, f.price], f.price);
  await f.reject(alice, "refundPurchase", [1n]);
  await f.reject(bob, "refundPurchase", [2n]);
  await f.write(admin, "issueTicket", [1n, f.price]);
  await f.write(alice, "buy", [3n, f.price], f.price);
  await chain.request({ method: "evm_setNextBlockTimestamp" as never, params: [Number(f.saleEndsAt)] as never });
  await chain.request({ method: "evm_mine" as never });
  await f.reject(alice, "refundPurchase", [3n]);
  await f.invariant();
});

test("organizer role is required to create or issue tickets, including after revocation", async () => {
  const f = await fixture();
  const role = keccak256(toHex("ORGANIZER_ROLE"));
  const times = [f.saleEndsAt, f.startsAt, f.startsAt + 400n, f.settlement];
  await f.reject(alice, "createEvent", times);
  await f.reject(alice, "grantRole", [role, alice.account.address]);
  await f.write(admin, "grantRole", [role, alice.account.address]);
  await f.write(alice, "createEvent", times);
  await f.reject(alice, "issueTicket", [1n, f.price]);
  await f.write(alice, "issueTicket", [2n, f.price]);
  await f.write(admin, "revokeRole", [role, alice.account.address]);
  await f.reject(alice, "issueTicket", [2n, f.price]);
  await f.reject(alice, "createEvent", times);
});

test("event inspectors admit only the current owner's unexpired QR once", async () => {
  const f = await fixture();
  await f.write(alice, "buy", [1n, f.price], f.price);
  await f.write(alice, "listForResale", [1n, f.price]);
  await f.write(bob, "buy", [2n, f.price], f.price);
  await f.reject(alice, "setInspector", [1n, alice.account.address, true]);
  await f.write(admin, "setInspector", [1n, admin.account.address, true]);
  await f.write(admin, "setInspector", [1n, treasury.account.address, true]);
  const domain = { name: "Ticket Chain Admission", version: "1", chainId: hardhat.id, verifyingContract: f.address };
  const types = { Admission: [{ name: "eventId", type: "uint256" }, { name: "ticketId", type: "uint256" },
    { name: "expiresAt", type: "uint64" }, { name: "nonce", type: "bytes16" }] } as const;
  const args = async (actor: typeof admin, expiresAt: bigint) => {
    const nonce = toHex(1, { size: 16 });
    const message = { eventId: 1n, ticketId: 1n, expiresAt, nonce };
    const signature = await actor.signTypedData({ domain, types, primaryType: "Admission", message });
    return [message.eventId, message.ticketId, expiresAt, nonce, signature];
  };
  const valid = await args(bob, f.startsAt + 90n);
  await f.reject(admin, "useTicket", valid);
  await chain.request({ method: "evm_setNextBlockTimestamp" as never, params: [Number(f.startsAt)] as never });
  await chain.request({ method: "evm_mine" as never });
  await f.reject(alice, "useTicket", valid);
  await f.reject(admin, "useTicket", await args(alice, f.startsAt + 90n));
  await f.reject(admin, "useTicket", await args(bob, f.startsAt - 1n));
  const results = await Promise.allSettled([admin, treasury].map(actor => actor.writeContract({ address: f.address, abi,
    functionName: "useTicket", args: valid, gas: 500000n }).then(hash => chain.waitForTransactionReceipt({ hash }))));
  assert.equal(results.filter(result => result.status === "fulfilled" && result.value.status === "success").length, 1);
  assert.deepEqual(await f.read("ticketInfo", [1n]), [1n, true]);
  await f.reject(admin, "useTicket", valid);
});
