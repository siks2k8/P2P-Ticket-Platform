import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
const root = process.cwd();
fs.mkdirSync(path.join(root, ".local"), { recursive: true });
const log = fs.openSync(path.join(root, ".local/contracts-test-chain.log"), "w");
const rpc = "http://127.0.0.1:18545";
const node = spawn(process.execPath, ["packages/contracts/node_modules/hardhat/dist/src/cli.js", "--config", "packages/contracts/hardhat.config.ts", "node", "--hostname", "127.0.0.1", "--port", "18545"], {
  stdio: ["ignore", log, log], env: { ...process.env, CHOKIDAR_USEPOLLING: "true" },
});
let result = 1;
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (node.exitCode !== null) throw new Error("Test chain failed; see .local/contracts-test-chain.log");
    try { const response = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }) }); if ((await response.json()).result === "0x7a69") { ready = true; break; } } catch { /* waiting */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!ready) throw new Error("Test chain timed out");
  const test = spawn(process.execPath, ["--import", "tsx", "--test", "packages/contracts/test/platform.test.ts"], { stdio: "inherit", env: { ...process.env, TEST_RPC: rpc } });
  result = await new Promise<number>(resolve => test.once("exit", code => resolve(code ?? 1)));
} finally { node.kill("SIGTERM"); }
process.exitCode = result;
