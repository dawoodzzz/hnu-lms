import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.ts";

// The fixtures and their verification queries are for the local Compose database only.
export function localUrl() {
  const url = new URL(process.env.DATABASE_URL);
  if (process.env.NODE_ENV === "production" || url.protocol !== "postgresql:" ||
      !["127.0.0.1", "localhost"].includes(url.hostname) || url.pathname !== "/hnu_dev" ||
      url.username !== "hnu" || [...url.searchParams.keys()].some(k => k !== "schema") ||
      (url.searchParams.get("schema") ?? "public") !== "public") {
    throw new Error("Use the local backend/.env for hnu_dev with the hnu role.");
  }
  return url;
}

export function localDatabase() {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: localUrl().href }) });
}

