import fs from "node:fs";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { createPublicClient, http, isAddress } from "viem";
import { localChain, ticketChain, type Deployment } from "@ticket-chain/shared";

const root = process.cwd();
if (fs.existsSync(path.join(root, ".env"))) process.loadEnvFile(path.join(root, ".env"));
const local = path.join(root, ".local");
const dbPort = Number(process.env.DEV_DB_PORT ?? 54329);
const webPort = Number(process.env.PORT ?? 3000);
const network = ticketChain(process.env.NEXT_PUBLIC_CHAIN_ID);
const isLocal = network.id === localChain.id;
const rpcUrl = process.env.RPC_URL ?? network.rpcUrls.default.http[0];
const reuseDeployment = process.env.REUSE_LOCAL_DEPLOYMENT === "1";
const useExternalChain = process.env.USE_EXTERNAL_CHAIN === "1" || reuseDeployment;
fs.mkdirSync(local, { recursive: true });
Object.assign(process.env, {
  DATABASE_URL: process.env.DATABASE_URL ?? `postgresql://postgres:postgres@127.0.0.1:${dbPort}/postgres?connection_limit=1&pool_timeout=30&pgbouncer=true&statement_cache_size=0`,
  RPC_URL: rpcUrl,
  ...(isLocal ? { NEXT_PUBLIC_RPC_URL: process.env.NEXT_PUBLIC_RPC_URL ?? rpcUrl } : {}),
  APP_ORIGIN: process.env.APP_ORIGIN ?? `http://localhost:${webPort}`,
  NEXT_PUBLIC_ENABLE_LOCAL_WALLET: isLocal ? process.env.NEXT_PUBLIC_ENABLE_LOCAL_WALLET ?? "true" : "false",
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
    try {
      const response = await fetch(process.env.RPC_URL!, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }), signal: AbortSignal.timeout(1500) });
      if (Number((await response.json()).result) === network.id) return;
    } catch { /* RPC is not ready yet. */ }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error(`Could not reach the configured ${network.name} RPC.`);
}
try {
  if (reuseDeployment && !isLocal) throw new Error("REUSE_LOCAL_DEPLOYMENT is for a running Hardhat chain.");
  if (!isLocal) {
    const file = process.env.TICKET_DEPLOYMENT_FILE;
    if (!file) throw new Error("Set TICKET_DEPLOYMENT_FILE to a Sepolia deployment manifest.");
    const deployment: Deployment = JSON.parse(fs.readFileSync(path.resolve(root, file), "utf8"));
    if (deployment.chainId !== network.id) throw new Error("Deployment manifest chain does not match the configured network.");
  }
  // An existing RPC would be reset/reused accidentally: refuse instead.
  try { const response = isLocal && !useExternalChain && await fetch(process.env.RPC_URL!, { signal: AbortSignal.timeout(500) }); if (response) throw new Error("RPC_PORT_IN_USE"); }
  catch (error) { if (error instanceof Error && error.message === "RPC_PORT_IN_USE") throw new Error("Local RPC port is in use. To keep the existing Hardhat chain and tickets, run REUSE_LOCAL_DEPLOYMENT=1 ./scripts/project.sh dev."); }
  if (reuseDeployment) {
    const file = path.resolve(root, process.env.TICKET_DEPLOYMENT_FILE ?? ".local/deployment.json");
    const deployment: Deployment = JSON.parse(fs.readFileSync(file, "utf8"));
    const client = createPublicClient({ chain: network, transport: http(process.env.RPC_URL, { retryCount: 0, timeout: 5000 }) });
    if (deployment.chainId !== network.id || !isAddress(deployment.address) ||
        await client.getChainId() !== network.id || !await client.getCode({ address: deployment.address })) {
      throw new Error("The saved ticket contract was not found on the running Hardhat chain.");
    }
    console.log("✓ Reusing the existing Hardhat chain and ticket contract");
  }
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
  if (isLocal && !useExternalChain) {
    const url = new URL(rpcUrl);
    if (url.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(url.hostname) || !url.port || url.pathname !== "/") {
      throw new Error("Managed Hardhat requires a loopback HTTP RPC URL with a port.");
    }
    run(path.join(root, "packages/contracts/node_modules/hardhat/dist/src/cli.js"), ["--config", "packages/contracts/hardhat.config.ts", "node", "--hostname", "127.0.0.1", "--port", url.port], "chain", true);
  }
  await waitRpc();
  if (isLocal && !reuseDeployment) await once("--import", ["tsx", "scripts/seed.ts"]);
  run("--import", ["tsx", "apps/indexer/src/worker.ts"], "indexer", true);
  run(path.join(root, "apps/web/node_modules/next/dist/bin/next"), ["dev", "apps/web", "--webpack", "--hostname", "127.0.0.1", "--port", String(webPort)], "web");
  console.log(`\nTICKET CHAIN → ${process.env.APP_ORIGIN}\n${network.name} · 테스트 ETH · .local/indexer.log\nCtrl+C로 전체 종료합니다.\n`);
} catch (error) { console.error(error); await stop(1); }
