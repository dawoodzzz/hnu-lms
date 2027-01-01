import { createHash } from "node:crypto";
import { z } from "zod";
import { amount, code, season, text } from "./common.ts";
import { production } from "../../../config.ts";

const key = z.string().regex(/^(0[1-9]|[1-9][0-9])$/);
const year = z.number().int().min(1900).max(2200);
const page = z.number().int().positive().max(100000);
const level = z.number().int().min(0).max(99);
const common = {
  schemaVersion: z.literal(1),
  version: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/),
  status: z
    .enum(["APPROVED", "PILOT"])
    .refine((v) => !production || v === "APPROVED", "Pilot packages are restricted to staging."),
  source: z.string().trim().min(3).max(240),
  sourceSha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  cohort: year,
};
const course = z.strictObject({
  code,
  titleEn: text.regex(/[A-Za-z]/),
  titleAr: text.regex(/[\u0621-\u064a]/),
  credits: amount,
  lectureHours: amount,
  tutorialHours: amount,
  labHours: amount,
  workshopHours: amount,
  sourcePage: page,
  prerequisites: z.array(code).max(50),
  plan: z.strictObject({
    category: z.enum(["UNIVERSITY", "GENERAL", "FACULTY", "SPECIALIZATION", "PROJECT", "TRAINING"]),
    mandatory: z.boolean(),
    level,
    season,
  }),
});
export const curriculum = z.strictObject({
  ...common,
  kind: z.literal("CURRICULUM"),
  coverage: z.enum(["PARTIAL", "FULL"]),
  faculty: z.strictObject({
    code: key,
    name: text,
    unitLabel: z.enum(["PROGRAM", "DEPARTMENT"]),
    sourcePage: page,
  }),
  program: z.strictObject({
    code: key,
    name: text,
    nameAr: text.regex(/[\u0621-\u064a]/),
    graduationCredits: amount.positive(),
    electiveCredits: amount,
    sourcePage: page,
  }),
  levels: z
    .array(z.strictObject({ number: level, label: text, minCredits: amount, sourcePage: page }))
    .min(1)
    .max(100),
  courses: z.array(course).min(1).max(500),
});
export const history = z.strictObject({
  ...common,
  kind: z.literal("HISTORY"),
  facultyCode: key,
  programCode: key,
  target: z.strictObject({ startYear: year, season }),
  students: z
    .array(
      z.strictObject({
        studentNo: z.string().regex(/^\d{4}-\d{2}-\d{2}-\d{5}$/),
        expectedAttempts: z.number().int().positive(),
        earnedCredits: amount,
        attempts: z
          .array(
            z.strictObject({
              sourcePage: page,
              sourceCode: code,
              courseCode: code,
              startYear: year,
              season,
              credits: amount,
              grade: text.max(12),
              percentage: amount.max(100).nullable(),
              scaleVersion: z.number().int().positive().max(32767),
              publishedAt: z.iso.datetime({ offset: true }),
            }),
          )
          .min(1)
          .max(150),
      }),
    )
    .min(1)
    .max(200),
});
export const format = z.discriminatedUnion("kind", [curriculum, history]);
export type Curriculum = z.infer<typeof curriculum>;
export type History = z.infer<typeof history>;
export type ReportRow = {
  type: string;
  key: string;
  page: number | null;
  state: "NEW" | "MATCH" | "CONFLICT" | "REJECTED";
  detail: string;
};
export const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export class Report {
  rows: ReportRow[] = [];
  add(type: string, key: string, page: number | null, state: ReportRow["state"], detail = "") {
    this.rows.push({ type, key, page, state, detail });
  }
  reject(key: string, detail: string, page: number | null = null) {
    this.add("Check", key, page, "REJECTED", detail);
  }
  get valid() {
    return !this.rows.some((r) => r.state === "CONFLICT" || r.state === "REJECTED");
  }
  compare(type: string, key: string, page: number, existing: unknown, differences: string[], detail: string) {
    this.add(
      type,
      key,
      page,
      !existing ? "NEW" : differences.length ? "CONFLICT" : "MATCH",
      differences.length ? "Different fields · " + differences.join(", ") : detail,
    );
  }
}
export const termKey = (t: { startYear: number; season: string }) =>
  t.startYear * 3 + ["FALL", "SPRING", "SUMMER"].indexOf(t.season);
export const hours = (c: Curriculum["courses"][number]) =>
  c.lectureHours + c.tutorialHours + c.labHours + c.workshopHours;
export const sum = (values: number[]) => Math.round(values.reduce((a, b) => a + b, 0) * 100) / 100;
