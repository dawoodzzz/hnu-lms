import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { z } from "zod";

export const model = "gemini-3.1-flash-lite";
export const keyInput = z
  .string()
  .trim()
  .min(24)
  .max(256)
  .regex(/^[a-zA-Z0-9_.-]+$/);
const criterion = z.strictObject({
  id: z.string().max(8),
  label: z.string().max(1004),
  points: z.number().positive(),
});
export const gradingRequest = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("status") }),
  z.strictObject({ action: z.literal("test") }),
  z.strictObject({ action: z.literal("replace"), key: keyInput }),
  z.strictObject({
    action: z.literal("grade"),
    instructions: z.string().max(12000),
    criteria: z.array(criterion).min(1).max(100),
    answer: z.string().min(1),
    reference: z.string().optional(),
    // Local privacy checks only. Never forward this field to the model.
    exclude: z.array(z.string()),
  }),
]);
export type Job = z.infer<typeof gradingRequest>;
export type GradeJob = Extract<Job, { action: "grade" }>;
export const failureMessages = {
  missing: "The university key is not configured. Manual marking is available.",
  invalid:
    "Gemini rejected the key or the request. Check the university key and API access.",
  quota: "Gemini quota reached. Try again later or mark manually.",
  busy: "Gemini is busy or unavailable. Try again later or mark manually.",
  blocked:
    "The file or guide may contain identifying information. Use fictional, anonymous content only.",
  pdf: "Use a readable, unencrypted PDF with selectable text on every page, up to 12 pages per file.",
  size: "The combined PDFs or grading guide are too large for this pilot. Mark manually.",
  unclear:
    "Gemini could not assess this work reliably. Review the submission manually.",
  response: "Invalid grading response. No mark has been recorded.",
  worker:
    "The grading connection is unavailable. Manual marking is still available.",
} as const;
export type Failure = keyof typeof failureMessages;
export class GradingError extends Error {
  readonly code: Failure;
  constructor(code: Failure) {
    super(failureMessages[code]);
    this.code = code;
  }
}
export const reply = z.union([
  z.strictObject({ configured: z.boolean() }),
  z.strictObject({
    scores: z
      .array(
        z.strictObject({
          id: z.string(),
          awarded: z.number().nonnegative().max(999999.999).multipleOf(0.001),
        }),
      )
      .max(100),
  }),
  z.strictObject({
    error: z.enum(Object.keys(failureMessages) as [Failure, ...Failure[]]),
  }),
]);
export type Reply = z.infer<typeof reply>;
export type Grader = (request: Job) => Promise<Reply>;

type Purpose = "gemini-key-v1" | "request-v1" | "reply-v1";
const derive = (secret: string, purpose: Purpose) =>
  Buffer.from(hkdfSync("sha256", secret, "hnu-grading", purpose, 32));
export function seal(secret: string, purpose: Purpose, value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", derive(secret, purpose), iv);
  const encrypted = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
}
export function unseal(secret: string, purpose: Purpose, bytes: Buffer) {
  const cipher = createDecipheriv(
    "aes-256-gcm",
    derive(secret, purpose),
    bytes.subarray(0, 12),
  );
  cipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([
    cipher.update(bytes.subarray(28)),
    cipher.final(),
  ]).toString("utf8");
}
