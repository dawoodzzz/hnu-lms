import type { Grader } from "../../grading/protocol.ts";
import { readFile, stat } from "node:fs/promises";
import { Prisma } from "../../generated/prisma/client.ts";
import { ApiError } from "../../http.ts";
import { sendGrading } from "../../grading/client.ts";
import { failureMessages, type Reply } from "../../grading/protocol.ts";
import { checkExisting } from "../academics/storage.ts";
import { privatePath } from "../academics/files.ts";
import { requireRule } from "./common.ts";
import type { Questions } from "./gradingGuide.ts";

export function rubric(questions: Questions) {
  return questions.flatMap((q, i) =>
    q.criteria.map((c, j) => ({
      id: i + 1 + "." + (j + 1),
      label: q.label + " · " + c.label,
      points: c.points,
    })),
  );
}
export function suggest(questions: Questions, response: Reply) {
  const criteria = rubric(questions);
  requireRule("scores" in response, failureMessages.response);
  const byId = new Map(response.scores.map((s) => [s.id, s.awarded]));
  requireRule(
    response.scores.length === criteria.length && byId.size === criteria.length,
    failureMessages.response,
  );
  let suggested = new Prisma.Decimal(0);
  const breakdown = criteria.map((c) => {
    const awarded = byId.get(c.id);
    requireRule(
      awarded !== undefined &&
        Number.isFinite(awarded) &&
        awarded >= 0 &&
        awarded <= c.points &&
        new Prisma.Decimal(awarded).decimalPlaces() <= 3,
      failureMessages.response,
    );
    suggested = suggested.plus(awarded);
    return { ...c, awarded };
  });
  return { suggested, breakdown };
}
export async function propose(
  grader: Grader | undefined,
  input: {
    questions: Questions;
    instructions: string;
    answer: string;
    reference: string | null;
    exclude: string[];
  },
) {
  const files = [input.answer, ...(input.reference ? [input.reference] : [])];
  const sizes = await Promise.all(files.map((key) => stat(privatePath(key))));
  const criteria = rubric(input.questions);
  requireRule(
    criteria.length <= 100 &&
      sizes.reduce((n, f) => n + f.size, 0) <= 12 * 1024 * 1024,
    failureMessages.size,
  );
  const load = async (key: string) => {
    await checkExisting(key);
    return (await readFile(privatePath(key))).toString("base64");
  };
  const response = await sendGrading(
    {
      action: "grade",
      criteria,
      instructions: input.instructions,
      exclude: input.exclude,
      answer: await load(input.answer),
      reference: input.reference ? await load(input.reference) : undefined,
    },
    grader,
  );
  return suggest(input.questions, response);
}

// Coalesce repeated clicks until the result is checked and committed. The
// database also enforces request idempotence after a restart or concurrent commit.
const pending = new Map<string, Promise<{ id: string }>>();
export async function once(key: string, fn: () => Promise<{ id: string }>) {
  const current = pending.get(key);
  if (current) return current;
  if (pending.size >= 4) throw new ApiError(503, failureMessages.busy);
  const next = fn();
  pending.set(key, next);
  try {
    return await next;
  } finally {
    pending.delete(key);
  }
}
