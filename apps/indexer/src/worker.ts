import { db } from "@ticket-chain/database";
import { chain, syncOnce } from "./sync.js";
let stopped = false;
process.on("SIGTERM", () => { stopped = true; });
process.on("SIGINT", () => { stopped = true; });
console.log(`Indexer running (${chain.chain.name})`);
while (!stopped) {
  try { await syncOnce(); } catch (error) { console.error(new Date().toISOString(), error); }
  await new Promise(resolve => setTimeout(resolve, 1000));
}
await db.$disconnect();
