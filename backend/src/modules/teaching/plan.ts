import { z } from "zod";
import { Prisma, type Offering } from "../../generated/prisma/client.ts";
import { uuid } from "../../http.ts";
import type { Transaction } from "../../db.ts";
import type { Principal } from "../auth/access.ts";
import { targetSection, requireRule } from "./common.ts";

const mark = z.number().positive().max(999999.999).multipleOf(0.001);
const question = z.strictObject({
  kind: z.enum(["MULTIPLE_CHOICE", "TRUE_FALSE", "WRITTEN", "SHORT_ANSWER"]),
  prompt: z.string().trim().min(1).max(3000),
  points: mark,
  choices: z.array(z.string().trim().min(1).max(500)).max(8).default([]),
  answerKey: z.string().trim().min(1).max(500).nullable().default(null),
});
const when = z
  .union([
    z.iso.datetime({ offset: true }),
    z.iso.datetime({ local: true, precision: -1 }),
  ])
  .nullish();
const edit = z.strictObject({
  id: uuid.optional(),
  kind: z.enum([
    "ASSIGNMENT",
    "PROJECT",
    "QUIZ",
    "EXAM",
    "PRACTICAL",
    "ATTENDANCE",
    "OTHER",
  ]),
  title: z.string().trim().min(1).max(120),
  instructions: z.string().trim().max(8000).nullish(),
  sectionId: uuid.nullish(),
  weight: z.number().min(0).max(100).optional(),
  maxScore: mark,
  opensAt: when,
  dueAt: when,
  closesAt: when,
  timeLimitMin: z.number().int().min(1).max(1440).nullish(),
  questions: z.array(question).max(100).default([]),
});
const revision = z.number().int().nonnegative();
const input = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("SAVE"), revision, item: edit }),
  z.strictObject({ action: z.literal("REMOVE"), revision, id: uuid }),
  z.strictObject({
    action: z.enum([
      "PUBLISH_ITEM",
      "UNPUBLISH_ITEM",
      "PUBLISH_ASSIGNMENT",
      "UNPUBLISH_ASSIGNMENT",
    ]),
    revision,
    id: uuid,
  }),
  z.strictObject({ action: z.enum(["PUBLISH", "FREEZE"]), revision }),
  z.strictObject({
    action: z.literal("REOPEN"),
    revision,
    reason: z.string().trim().min(3).max(500),
  }),
]);
async function instant(tx: Transaction, v?: string | null) {
  if (!v) return null;
  if (v.length !== 16) return new Date(v);
  const [row] = await tx.$queryRaw<
    { at: Date; local: string }[]
  >`SELECT ${v}::timestamp AT TIME ZONE 'Africa/Cairo' AS at, to_char((${v}::timestamp AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD"T"HH24:MI') AS local`;
  requireRule(row && row.local === v, "Choose a valid Cairo date and time.");
  return row.at;
}
export async function changePlan(
  tx: Transaction,
  g: Offering,
  actor: Principal,
  body: unknown,
) {
  const data = input.parse(body);
  const actorId = actor.id;
  const doctor = actor.role === "DOCTOR";
  requireRule(
    doctor || !["PUBLISH", "FREEZE", "REOPEN"].includes(data.action),
    "Use individual activity controls.",
  );
  requireRule(
    g.gradingRevision === data.revision,
    "The activities changed. Reload before editing.",
  );

  const items = await tx.assessment.findMany({
    where: {
      offeringId: g.id,
      ...(doctor
        ? {}
        : {
            createdBy: actor.id,
            section: { is: { assistants: { some: { taId: actor.id } } } },
          }),
    },
    include: { _count: { select: { results: true } } },
  });
  const used = items.some((a) => a._count.results > 0);
  let state = g.gradingState;
  let detail = "";
  let itemId: string | undefined;
  if (data.action === "REOPEN") {
    requireRule(!used, "The marking plan already has attempts or grades.");
    requireRule(
      state === "PUBLISHED",
      "Only a published plan can return to draft.",
    );
    state = "DRAFT";
    await tx.assessment.updateMany({
      where: { offeringId: g.id, sectionId: null },
      data: { publishedAt: null },
    });
  } else if (data.action === "FREEZE") {
    requireRule(state === "PUBLISHED", "Publish the plan before freezing.");
    state = "FROZEN";
  } else {
    if (data.action === "PUBLISH") {
      requireRule(items.length, "Add an activity first.");
      state = "PUBLISHED";
      await tx.assessment.updateMany({
        where: { offeringId: g.id, publishedAt: null, sectionId: null },
        data: { publishedAt: new Date() },
      });
    } else if ("id" in data && data.action !== "REMOVE") {
      const item = items.find((a) => a.id === data.id);
      requireRule(
        item &&
          (!data.action.endsWith("_ASSIGNMENT") || item.kind === "ASSIGNMENT"),
        "Choose an activity you manage.",
      );
      const publish = data.action.startsWith("PUBLISH");
      requireRule(
        publish === !item.publishedAt,
        "The activity visibility already changed.",
      );
      requireRule(
        !item._count.results,
        "This activity already has submissions or marks.",
      );
      await tx.assessment.update({
        where: { id: item.id },
        data: { publishedAt: publish ? new Date() : null },
      });
      itemId = item.id;
      detail = item.title;
    } else if (data.action === "REMOVE") {
      const old = items.find((a) => a.id === data.id);
      requireRule(
        old && !old.publishedAt && !old._count.results,
        "Choose a draft item in this group.",
      );
      detail = old.title;
      await tx.quizQuestion.deleteMany({ where: { assessmentId: old.id } });
      await tx.assessment.delete({ where: { id: old.id } });
    } else if (data.action === "SAVE") {
      const {
        id,
        questions,
        kind,
        timeLimitMin,
        weight: _legacy,
        sectionId,
        ...v
      } = data.item;
      const old = items.find((a) => a.id === id);
      requireRule(
        !id || (old && !old.publishedAt && !old._count.results),
        "Choose a draft item in this group.",
      );
      const scope = await targetSection(
        tx,
        actor,
        g.id,
        sectionId ?? old?.sectionId,
      );
      requireRule(
        !old || scope === old.sectionId,
        "A draft cannot move between sections.",
      );
      const online =
        ["ASSIGNMENT", "PROJECT", "QUIZ"].includes(kind) &&
        !!(
          v.opensAt ||
          v.dueAt ||
          v.closesAt ||
          questions.length ||
          timeLimitMin
        );
      const opensAt = await instant(tx, v.opensAt),
        dueAt = await instant(tx, v.dueAt),
        closesAt = await instant(tx, v.closesAt);
      requireRule(
        !online ||
          (opensAt &&
            dueAt &&
            closesAt &&
            opensAt < dueAt &&
            dueAt <= closesAt),
        "Set opening, due and closing times in order.",
      );
      requireRule(
        online || !(opensAt || dueAt || closesAt),
        "Manual grade items do not accept online submissions.",
      );
      if (online && kind === "QUIZ") {
        requireRule(
          timeLimitMin &&
            questions.length &&
            questions
              .reduce((n, q) => n.add(q.points), new Prisma.Decimal(0))
              .eq(v.maxScore),
          "Set a timer and make question points equal the maximum score.",
        );
        for (const q of questions) {
          requireRule(
            q.kind === "WRITTEN" ? !q.answerKey : !!q.answerKey,
            "Supply a key for automatic questions only.",
          );
          if (q.kind === "TRUE_FALSE")
            requireRule(
              ["true", "false"].includes(q.answerKey!),
              "Choose true or false.",
            );
          if (q.kind === "MULTIPLE_CHOICE")
            requireRule(
              q.choices.length >= 2 &&
                new Set(q.choices).size === q.choices.length &&
                q.choices.includes(q.answerKey!),
              "Enter distinct options and select one correct answer.",
            );
          else
            requireRule(
              !q.choices.length,
              "Only multiple-choice questions accept options.",
            );
        }
      } else
        requireRule(
          !questions.length && !timeLimitMin,
          "Only quizzes accept questions and timers.",
        );
      const values = {
        ...v,
        sectionId: scope,
        kind,
        opensAt,
        dueAt,
        closesAt,
        timeLimitMin: timeLimitMin ?? null,
        instructions: v.instructions || null,
      };
      const saved = old
        ? await tx.assessment.update({ where: { id: old.id }, data: values })
        : await tx.assessment.create({
            data: {
              ...values,
              weight: 0,
              createdBy: actorId,
              offeringId: g.id,
            },
          });
      itemId = saved.id;
      if (old)
        await tx.quizQuestion.deleteMany({ where: { assessmentId: saved.id } });
      if (questions.length)
        await tx.quizQuestion.createMany({
          data: questions.map((q, i) => ({
            ...q,
            position: i + 1,
            assessmentId: saved.id,
          })),
        });
      detail = saved.title + " / " + saved.maxScore;
    }
  }
  const row = await tx.offering.update({
    where: { id: g.id },
    data: { gradingState: state, gradingRevision: { increment: 1 } },
    select: { gradingState: true, gradingRevision: true },
  });
  await tx.auditEvent.create({
    data: {
      actorId,
      action: "plan_" + data.action.toLowerCase(),
      entityType: "grading_plan",
      entityId: g.id,
      oldValue: g.gradingState + " #" + g.gradingRevision,
      newValue: state + " #" + row.gradingRevision,
      reason: data.action === "REOPEN" ? data.reason : detail || null,
    },
  });
  return { ...row, itemId };
}
