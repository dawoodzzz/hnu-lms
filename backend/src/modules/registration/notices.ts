import type { Database, Transaction } from "../../db.ts";
import { transport } from "../auth/mail.ts";
import { config } from "../../config.ts";

export function notice(
  tx: Transaction,
  enrollmentId: string,
  eventKey: string,
  outcome: string,
  reason?: string,
) {
  return tx.registrationNotice.create({
    data: { enrollmentId, eventKey, outcome, reason },
  });
}

// Claim briefly in the database. Never hold a transaction open during SMTP.
export async function deliver(
  db: Database,
  send: (email: string, id: string) => Promise<void>,
) {
  const now = new Date();
  const rows = await db.registrationNotice.findMany({
    where: {
      sentAt: null,
      nextAt: { lte: now },
      enrollment: { studentTerm: { student: { user: { state: "ACTIVE" } } } },
    },
    orderBy: [{ nextAt: "asc" }, { id: "asc" }],
    take: 20,
    select: {
      id: true,
      attempts: true,
      enrollment: {
        select: {
          studentTerm: {
            select: {
              student: { select: { user: { select: { email: true } } } },
            },
          },
        },
      },
    },
  });
  for (const row of rows) {
    const claimed = await db.registrationNotice.updateMany({
      where: {
        id: row.id,
        sentAt: null,
        nextAt: { lte: now },
        attempts: row.attempts,
      },
      data: {
        attempts: { increment: 1 },
        nextAt: new Date(Date.now() + 120000),
      },
    });
    if (!claimed.count) continue;
    let sent = false;
    try {
      await send(row.enrollment.studentTerm.student.user.email, row.id);
      sent = true;
    } catch {
      /* No addresses or delivery diagnostics in logs. */
    }
    await db.registrationNotice.updateMany({
      where: { id: row.id, sentAt: null, attempts: row.attempts + 1 },
      data: sent
        ? { sentAt: new Date() }
        : {
            nextAt: new Date(
              Date.now() +
                Math.min(86400, 60 * 2 ** Math.min(row.attempts, 11)) * 1000,
            ),
          },
    });
  }
}
export function startDelivery(db: Database) {
  const smtp = transport();
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await deliver(db, async (to, id) => {
        await smtp.sendMail({
          from: config.SMTP_FROM,
          to,
          messageId: "<" + id + "@registration.hnu>",
          subject: "HNU registration update",
          text: "There is a new decision in your HNU account. Sign in and open Registration to view it.",
        });
      });
    } catch {
      console.error("Registration delivery temporarily unavailable.");
    } finally {
      running = false;
    }
  };
  void tick();
  return setInterval(tick, 15000).unref();
}
