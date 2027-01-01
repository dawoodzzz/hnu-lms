import { connect, audit, type Database } from "./db.ts";
import { universityEmail } from "./http.ts";
import { makeCode, codeDigest } from "./modules/auth/security.ts";
import { createMailer, type Mailer } from "./modules/auth/mail.ts";
import { z } from "zod";

export async function inviteFirst(
  email: string,
  nameEn: string,
  nameAr: string,
  database?: Database,
  send: Mailer = createMailer(),
) {
  email = universityEmail.parse(email);
  const name = z.string().trim().min(2).max(100);
  const db = database ?? connect();
  const code = makeCode();
  try {
    const issued = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(690455)`;
      const existing = await tx.user.findMany({
        where: { role: "SUPER_ADMIN" },
        select: { id: true, email: true, state: true, tokenExpiresAt: true },
      });
      const first = existing[0];
      if (
        existing.length > 1 ||
        (first &&
          (first.state !== "INVITED" ||
            email !== first.email ||
            (first.tokenExpiresAt && first.tokenExpiresAt > new Date())))
      )
        throw Error("Bootstrap invitation unavailable.");
      const { id } =
        first ??
        (await tx.user.create({
          data: {
            email,
            nameEn: name.parse(nameEn),
            nameAr: name.parse(nameAr),
            role: "SUPER_ADMIN",
            state: "INVITED",
          },
          select: { id: true },
        }));
      const tokenDigest = codeDigest(id, "ACTIVATION", code);
      await tx.user.update({
        where: { id },
        data: { tokenDigest, tokenPurpose: "ACTIVATION", tokenExpiresAt: new Date(Date.now() + 600000) },
        select: { id: true },
      });
      await audit(tx, null, "bootstrap_invited", id);
      return { id, tokenDigest };
    });
    try {
      await send(email, "ACTIVATION", code);
    } catch {
      await db.user.updateMany({
        where: issued,
        data: { tokenDigest: null, tokenPurpose: null, tokenExpiresAt: null },
      });
      await audit(db, null, "bootstrap_delivery_failed", issued.id);
      throw Error("Invitation delivery failed.");
    }
  } finally {
    if (!database) await db.$disconnect();
  }
}
if (process.argv[2] === "invite") {
  try {
    await inviteFirst(process.argv[3] ?? "", process.argv[4] ?? "", process.argv[5] ?? "");
    console.log("Invitation sent. Complete activation within ten minutes.");
  } catch {
    console.error("Invitation failed. Check initial account, university address, names and mail service.");
    process.exitCode = 1;
  }
}
