import fs from "node:fs";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const root = process.cwd();
const local = path.join(root, ".local");
const dbPort = Number(process.env.DEV_DB_PORT ?? 54329);
const webPort = Number(process.env.PORT ?? 3000);
fs.mkdirSync(local, { recursive: true });
Object.assign(process.env, {
  DATABASE_URL: process.env.DATABASE_URL ?? `postgresql://postgres:postgres@127.0.0.1:${dbPort}/postgres?connection_limit=1&pool_timeout=30&pgbouncer=true&statement_cache_size=0`,
  RPC_URL: process.env.RPC_URL ?? "http://127.0.0.1:8545",
  APP_ORIGIN: process.env.APP_ORIGIN ?? `http://localhost:${webPort}`,
  NEXT_PUBLIC_ENABLE_LOCAL_WALLET: process.env.NEXT_PUBLIC_ENABLE_LOCAL_WALLET ?? "true",
  TICKET_ROOT: root,
  XDG_CACHE_HOME: path.join(local, "cache"),
  NEXT_TELEMETRY_DISABLED: "1",
  CHOKIDAR_USEPOLLING: "true",
  WATCHPACK_POLLING: "true",
});
const children: ChildProcess[] = [];
let postgres: PGlite | undefined;
let pgServer: PGLiteSocketServer | undefined;
let stopping = false;
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children.reverse()) if (child.pid) {
    try { process.kill(-child.pid, "SIGTERM"); } catch { /* child already stopped */ }
  }
  await pgServer?.stop().catch(console.error);
  await postgres?.close().catch(console.error);
  process.exit(code);
}
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());
function run(file: string, args: string[], label: string, quiet = false) {
  const log = quiet ? fs.openSync(path.join(local, `${label}.log`), "a") : undefined;
  const child = spawn(process.execPath, [file, ...args], { cwd: root, env: process.env, detached: true, stdio: quiet ? ["ignore", log!, log!] : "inherit" });
  children.push(child);
  child.on("exit", code => { if (!stopping && code !== 0) { console.error(`${label} exited (${code}). See .local/${label}.log`); void stop(1); } });
  return child;
}
async function once(file: string, args: string[]) {
  const child = run(file, args, "setup");
  await new Promise<void>((resolve, reject) => { child.once("error", reject); child.once("exit", code => code === 0 ? resolve() : reject(new Error(`Setup exited ${code}`))); });
}
async function waitRpc() {
  for (let attempt = 0; attempt < 100; attempt++) {
    try { const response = await fetch(process.env.RPC_URL!, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }) }); if ((await response.json()).result === "0x7a69") return; } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error("Local blockchain did not start. Check .local/chain.log");
}
try {
  // An existing RPC would be reset/reused accidentally: refuse instead.
  try { const response = !process.env.USE_EXTERNAL_CHAIN && await fetch(process.env.RPC_URL!, { signal: AbortSignal.timeout(500) }); if (response) throw new Error("RPC_PORT_IN_USE"); }
  catch (error) { if (error instanceof Error && error.message === "RPC_PORT_IN_USE") throw new Error("Port 8545 is already in use; stop that process before pnpm dev."); }
  if (!process.env.USE_EXTERNAL_POSTGRES) {
    postgres = await PGlite.create(path.join(local, `pglite-${dbPort}`));
    pgServer = new PGLiteSocketServer({ db: postgres, port: dbPort, host: "127.0.0.1", maxConnections: 20 });
    await pgServer.start();
    console.log(`✓ PGlite (embedded PostgreSQL) ready (127.0.0.1:${dbPort})`);
  }
  const prisma = path.join(root, "packages/database/node_modules/prisma/build/index.js");
  await once(prisma, ["generate", "--schema", "packages/database/prisma/schema.prisma"]);
  await once(path.join(root, "node_modules/typescript/bin/tsc"), ["-p", "packages/database/tsconfig.build.json"]);
  await once(prisma, ["db", "push", "--schema", "packages/database/prisma/schema.prisma", "--skip-generate"]);
  if (!process.env.USE_EXTERNAL_CHAIN) run(path.join(root, "packages/contracts/node_modules/hardhat/dist/src/cli.js"), ["--config", "packages/contracts/hardhat.config.ts", "node", "--hostname", "127.0.0.1"], "chain", true);
  await waitRpc();
  const tsx = path.join(root, "node_modules/tsx/dist/cli.mjs");
  await once(tsx, ["scripts/seed.ts"]);
  run(tsx, ["apps/indexer/src/worker.ts"], "indexer", true);
  run(path.join(root, "apps/web/node_modules/next/dist/bin/next"), ["dev", "apps/web", "--webpack", "--hostname", "127.0.0.1", "--port", String(webPort)], "web");
  console.log(`\nTICKET CHAIN → ${process.env.APP_ORIGIN}\n로컬 테스트 ETH 전용 · .local/chain.log / .local/indexer.log\nCtrl+C로 전체 종료합니다. 체인은 재시작할 때 새로 생성됩니다.\n`);
} catch (error) { console.error(error); await stop(1); }
