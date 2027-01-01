import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "./generated/prisma/client.ts";
import { config } from "./config.ts";

export type Database = PrismaClient;
export type Transaction = Prisma.TransactionClient;

export function connect() {
  const url = new URL(config.DATABASE_URL);
  const schema = url.searchParams.get("schema") ?? "public";
  if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error("Invalid PostgreSQL schema name.");
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: url.href, connectionTimeoutMillis: 5000, max: config.DB_POOL_MAX,
      options: "-c search_path=" + schema }, { schema }),
  });
}

export function audit(tx: Transaction, actorId: string | null, action: string,
                      entityId: string, entityType = "user", reason?: string) {
  return tx.auditEvent.create({
    data: { actorId, action, entityType, entityId, reason }, select: { id: true },
  });
}
