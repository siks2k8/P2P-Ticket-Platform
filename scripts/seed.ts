import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createPublicClient, createWalletClient, http, parseEther } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { hardhat } from "viem/chains";
import { db } from "../packages/database/src/index.js";
import { compile } from "../packages/contracts/scripts/compile.js";

const artifact = compile();
const account = mnemonicToAccount("test test test test test test test test test test test junk");
const publicClient = createPublicClient({ chain: hardhat, transport: http(process.env.RPC_URL) });
if (await publicClient.getChainId() !== hardhat.id) throw new Error("Sample tickets require a local Hardhat chain.");
const wallet = createWalletClient({ chain: hardhat, account, transport: http(process.env.RPC_URL) });
const hash = await wallet.deployContract({ ...artifact, args: [account.address, account.address] });
const receipt = await publicClient.waitForTransactionReceipt({ hash });
if (!receipt.contractAddress || receipt.status !== "success") throw new Error("Contract deployment failed");
const deployment = { address: receipt.contractAddress, chainId: 31337, blockNumber: receipt.blockNumber.toString(), deployedAt: new Date().toISOString(), instanceId: randomUUID(), admin: account.address };
fs.writeFileSync(path.resolve(process.cwd(), process.env.TICKET_DEPLOYMENT_FILE ?? ".local/deployment.json"), JSON.stringify(deployment, null, 2));
const now = BigInt((await publicClient.getBlock()).timestamp);
const samples = [
  { title: "인디 나이트 2026", category: "공연", location: "서울 · 라이브 스튜디오", posterTitle: "INDIE\nNIGHT\n2026", theme: "orange", price: "0.01", days: 14, description: "가까운 무대에서 만나는 새로운 음악. 자유석 티켓으로 나만의 라이브 나이트를 즐겨보세요." },
  { title: "캠퍼스 페스타", category: "지역행사", location: "세종 · 캠퍼스 야외 무대", posterTitle: "CAMPUS\nFESTA", theme: "teal", price: "0.008", days: 21, description: "음악과 이야기가 함께하는 캠퍼스 축제입니다. 자유석으로 운영합니다." },
  { title: "지역 음악 축제", category: "공연", location: "대전 · 문화 공원", posterTitle: "CITY\nSOUNDS", theme: "blue", price: "0.012", days: 28, description: "우리 동네 아티스트와 함께하는 주말 음악 축제. 티켓의 발급과 소유 이력을 확인할 수 있습니다." },
  { title: "블록체인 밋업", category: "전시", location: "서울 · 커뮤니티 홀", posterTitle: "ON\nCHAIN\nMEETUP", theme: "pink", price: "0.005", days: 35, description: "블록체인 기술과 새로운 서비스를 함께 이야기하는 커뮤니티 행사입니다." },
];
for (const [index, sample] of samples.entries()) {
  const startsAt = now + BigInt(sample.days * 86400);
  const endsAt = startsAt + 4n * 3600n;
  const settlementAt = endsAt + 86400n;
  const saleEndsAt = startsAt - 3600n;
  const eventHash = await wallet.writeContract({ address: deployment.address, abi: artifact.abi, functionName: "createEvent", args: [saleEndsAt, startsAt, endsAt, settlementAt] });
  await publicClient.waitForTransactionReceipt({ hash: eventHash });
  const id = index + 1;
  await db.chainEvent.create({ data: { key: `${deployment.instanceId}:${id}`, instanceId: deployment.instanceId, chainEventId: id, organizer: account.address.toLowerCase(), title: sample.title, category: sample.category, location: sample.location, posterTitle: sample.posterTitle, theme: sample.theme, description: sample.description, saleEndsAt: new Date(Number(saleEndsAt) * 1000), startsAt: new Date(Number(startsAt) * 1000), endsAt: new Date(Number(endsAt) * 1000), settlementAt: new Date(Number(settlementAt) * 1000) } });
  for (let j = 0; j < 3; j++) {
    const issueHash = await wallet.writeContract({ address: deployment.address, abi: artifact.abi, functionName: "issueTicket", args: [BigInt(id), parseEther(sample.price)] });
    await publicClient.waitForTransactionReceipt({ hash: issueHash });
  }
}
// Import after compile so generated ABI exists on first run.
const { syncOnce } = await import("../apps/indexer/src/sync.js");
await syncOnce();
await db.$disconnect();
console.log(`✓ TicketPlatform deployed ${deployment.address} · 4 events / 12 tickets (test ETH)`);
