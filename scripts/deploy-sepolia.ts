import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { createPublicClient, createWalletClient, http, isAddress, zeroAddress, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { compile } from "../packages/contracts/scripts/compile.js";
import type { Deployment } from "@ticket-chain/shared";

if (existsSync(".env")) process.loadEnvFile(".env");
const rpc = process.env.SEPOLIA_RPC_URL;
const key = process.env.SEPOLIA_DEPLOYER_KEY;
if (!rpc || !key || !/^0x[0-9a-f]{64}$/i.test(key)) {
  throw new Error("Set SEPOLIA_RPC_URL and SEPOLIA_DEPLOYER_KEY in the server environment.");
}
const file = resolve(process.env.TICKET_DEPLOYMENT_FILE ?? ".local/sepolia-deployment.json");
if (existsSync(file)) throw new Error("The deployment manifest already exists. Select a separate TICKET_DEPLOYMENT_FILE.");
mkdirSync(dirname(file), { recursive: true });

const account = privateKeyToAccount(key as `0x${string}`);
const treasury = process.env.SEPOLIA_TREASURY_ADDRESS ?? account.address;
if (!isAddress(treasury) || treasury.toLowerCase() === zeroAddress) throw new Error("The Sepolia treasury address is invalid.");
const transport = http(rpc);
const client = createPublicClient({ chain: sepolia, transport });
if (await client.getChainId() !== sepolia.id) throw new Error("This command only deploys to Sepolia.");
const wallet = createWalletClient({ chain: sepolia, account, transport });
const hash = await wallet.deployContract({ ...compile(), args: [account.address, treasury as Address] });
console.log(`Sepolia deployment submitted: ${hash}`);
const receipt = await client.waitForTransactionReceipt({ hash, confirmations: 3, timeout: 180_000 });
if (!receipt.contractAddress || receipt.status !== "success") throw new Error(`Sepolia deployment failed. Transaction: ${hash}`);
const manifest: Deployment = { address: receipt.contractAddress, admin: account.address, chainId: sepolia.id,
  blockNumber: receipt.blockNumber.toString(), deployedAt: new Date().toISOString(), instanceId: randomUUID() };
writeFileSync(file, JSON.stringify(manifest, null, 2), { flag: "wx", mode: 0o600 });
console.log(`Sepolia TicketPlatform ${manifest.address}\nManifest ${file}`);
