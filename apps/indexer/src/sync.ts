import fs from "node:fs";
import path from "node:path";
import { createPublicClient, http } from "viem";
import { hardhat } from "viem/chains";
import { ticketAbi } from "@ticket-chain/shared/abi";
import type { Deployment } from "@ticket-chain/shared";
import { db } from "@ticket-chain/database";

export function getDeployment(): Deployment {
  return JSON.parse(fs.readFileSync(path.join(process.env.TICKET_ROOT ?? process.cwd(), ".local/deployment.json"), "utf8"));
}
export const chain = createPublicClient({ chain: hardhat, transport: http(process.env.RPC_URL ?? "http://127.0.0.1:8545") });
export async function syncOnce() {
  const deployment = getDeployment();
  const instanceId = deployment.instanceId;
  let cursor = await db.syncCursor.findUnique({ where: { instanceId } });
  const head = await chain.getBlockNumber({ cacheTime: 0 });
  // Local chain has immediate confirmation. Public deployment must configure a finality depth.
  if (cursor) {
    const canonical = cursor.block <= head ? await chain.getBlock({ blockNumber: cursor.block }) : null;
    if (canonical?.hash !== cursor.blockHash) {
      await db.$transaction([
        db.ticket.deleteMany({ where: { instanceId } }), db.trade.deleteMany({ where: { instanceId } }),
        db.indexedLog.deleteMany({ where: { instanceId } }), db.syncCursor.delete({ where: { instanceId } }),
        db.chainEvent.updateMany({ where: { instanceId }, data: { state: 0 } }),
      ]);
      cursor = null;
      console.warn("Chain reorganization detected; replaying projections from deployment block.");
    }
  }
  const fromBlock = cursor ? cursor.block + 1n : BigInt(deployment.blockNumber);
  if (fromBlock > head) return;
  const toBlock = fromBlock + 499n < head ? fromBlock + 499n : head;
  const logs = await chain.getContractEvents({ address: deployment.address, abi: ticketAbi, fromBlock, toBlock, strict: true });
  const last = await chain.getBlock({ blockNumber: toBlock });
  const times = new Map<bigint, Date>();
  for (const log of logs) if (log.eventName === "Purchased" && !times.has(log.blockNumber)) {
    const block = await chain.getBlock({ blockNumber: log.blockNumber });
    times.set(log.blockNumber, new Date(Number(block.timestamp) * 1000));
  }
  await db.$transaction(async tx => {
    // Serialize duplicate workers; cursor is checked again after the lock.
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(84201636)`;
    const current = await tx.syncCursor.findUnique({ where: { instanceId } });
    if (current && current.block >= toBlock) return;
    for (const log of logs) {
      const key = `${instanceId}:${deployment.chainId}:${log.transactionHash}:${log.logIndex}`;
      if (await tx.indexedLog.findUnique({ where: { key } })) continue;
      const idKey = (id: bigint) => `${instanceId}:${id}`;
      switch (log.eventName) {
        case "EventCreated": {
          const a = log.args;
          const data = { organizer: a.organizer.toLowerCase(), saleEndsAt: new Date(Number(a.saleEndsAt) * 1000), startsAt: new Date(Number(a.startsAt) * 1000), endsAt: new Date(Number(a.endsAt) * 1000), settlementAt: new Date(Number(a.settlementAt) * 1000), state: 0 };
          await tx.chainEvent.upsert({ where: { key: idKey(a.eventId) }, create: { key: idKey(a.eventId), instanceId, chainEventId: Number(a.eventId), ...data }, update: data }); break;
        }
        case "TicketIssued": {
          const a = log.args;
          await tx.ticket.upsert({ where: { key: idKey(a.ticketId) }, create: { key: idKey(a.ticketId), instanceId, ticketId: Number(a.ticketId), eventId: Number(a.eventId), owner: a.owner.toLowerCase() }, update: { owner: a.owner.toLowerCase(), used: false, listingId: null, seller: null, price: null } }); break;
        }
        case "ListingOpened": {
          const a = log.args;
          await tx.ticket.update({ where: { key: idKey(a.ticketId) }, data: { listingId: Number(a.listingId), seller: a.seller.toLowerCase(), price: a.price.toString(), primary: a.primary } }); break;
        }
        case "ListingCancelled":
          await tx.ticket.update({ where: { key: idKey(log.args.ticketId) }, data: { listingId: null, seller: null, price: null } }); break;
        case "Purchased": {
          const a = log.args;
          await tx.ticket.update({ where: { key: idKey(a.ticketId) }, data: { owner: a.buyer.toLowerCase(), listingId: null, seller: null, price: null, primary: false } });
          await tx.trade.create({ data: { key: idKey(a.tradeId), instanceId, tradeId: Number(a.tradeId), eventId: Number(a.eventId), ticketId: Number(a.ticketId), buyer: a.buyer.toLowerCase(), seller: a.seller.toLowerCase(), gross: a.gross.toString(), fee: a.fee.toString(), txHash: log.transactionHash, createdAt: times.get(log.blockNumber)! } }); break;
        }
        case "EventCancelled":
        case "EventSettled":
          await tx.chainEvent.update({ where: { key: idKey(log.args.eventId) }, data: { state: log.eventName === "EventCancelled" ? 1 : 2 } }); break;
        case "TradeRefunded":
        case "TradeDistributed":
          await tx.trade.update({ where: { key: idKey(log.args.tradeId) }, data: { status: log.eventName === "TradeRefunded" ? 1 : 2 } }); break;
      }
      await tx.indexedLog.create({ data: { key, instanceId, block: log.blockNumber, blockHash: log.blockHash } });
    }
    await tx.syncCursor.upsert({ where: { instanceId }, create: { instanceId, block: toBlock, blockHash: last.hash! }, update: { block: toBlock, blockHash: last.hash! } });
  }, { timeout: 30000 });
}
