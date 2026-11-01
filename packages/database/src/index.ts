import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
const scope = globalThis as unknown as { ticketDb?: PrismaClient };
export const db = scope.ticketDb ?? new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL, max: 1 }) });
if (process.env.NODE_ENV !== "production") scope.ticketDb = db;
