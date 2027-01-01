import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { GradingError, type GradeJob } from "./protocol.ts";

const run = promisify(execFile);
const limit = 12 * 1024 * 1024;
export function inspectText(input: string, exclude: string[]) {
  const normalize = (s: string) =>
    s
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[٠-٩]/g, (x) => String(x.charCodeAt(0) - 1632))
      .replace(/[۰-۹]/g, (x) => String(x.charCodeAt(0) - 1776))
      .replace(/[\p{Cf}ـ\u064B-\u065F\u0670]/gu, "")
      .replace(/[إأآٱ]/gu, "ا")
      .replace(/[ىی]/gu, "ي");
  const text = normalize(input);
  const compact = text.replace(/\s+/gu, "");
  // Some PDFs expose Arabic in visual rather than logical character order.
  const reversed = Array.from(compact).reverse().join("");
  const label =
    /(?:student(?:name|id|number|no\.?)|اسم(?:الطالب|الطالبة)|(?:ال)?رقم(?:الطالب|الطالبة|الجامعي)|كودالطالب|الرقمالقومي|universityid)(?:[:#：=]|\d)|[:#：=](?:اسمالطالب|الرقمالجامعي)/u;
  const identity = (s: string) => s.replace(/[\s._-]+/gu, "");
  if (
    /[^\s@]@[^\s@]{1,254}\.[^\s@]/u.test(compact) ||
    /(?:\d[ \t-]?){7}\d/u.test(text) ||
    label.test(compact) ||
    label.test(reversed) ||
    exclude.some((value) => {
      const needle = identity(normalize(value));
      return (
        needle.length >= 4 &&
        (identity(compact).includes(needle) ||
          identity(reversed).includes(needle))
      );
    })
  )
    throw new GradingError("blocked");
}

// Reprint only page content. Do not forward uploaded filenames, author metadata,
// links, annotations, scripts or attachments. This is not a guarantee of anonymity.
async function cleanPdf(raw: string, exclude: string[]) {
  const dir = await mkdtemp(join(tmpdir(), "grade-"));
  try {
    const input = join(dir, "input.pdf"),
      output = join(dir, "pages.pdf");
    const file = Buffer.from(raw, "base64");
    if (file.length > limit) throw new GradingError("size");
    await writeFile(input, file, { mode: 0o600 });
    const opts = { timeout: 8000, maxBuffer: 1024 * 1024, windowsHide: true };
    const info = (await run("pdfinfo", [input], opts)).stdout;
    const count = Number(info.match(/^Pages:\s*(\d+)/m)?.[1]);
    if (!count || count > 12 || !/^Encrypted:\s*no/m.test(info))
      throw new GradingError("pdf");
    const text = (await run("pdftotext", ["-enc", "UTF-8", input, "-"], opts))
      .stdout;
    const pages = text.split("\f").slice(0, count);
    if (
      pages.length !== count ||
      pages.some((page) => !/[\p{L}\p{N}]/u.test(page))
    )
      throw new GradingError("pdf");
    inspectText(text, exclude);
    await run("pdftocairo", ["-pdf", "-origpagesizes", input, output], opts);
    if ((await stat(output)).size > limit) throw new GradingError("size");
    return (await readFile(output)).toString("base64");
  } catch (error) {
    throw error instanceof GradingError ? error : new GradingError("pdf");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
export async function prepare(job: GradeJob) {
  const { instructions, criteria, exclude } = job;
  inspectText(
    [instructions, ...criteria.map((c) => c.label)].join("\n"),
    exclude,
  );
  const answer = await cleanPdf(job.answer, exclude);
  const reference = job.reference
    ? await cleanPdf(job.reference, exclude)
    : undefined;
  if (answer.length + (reference?.length ?? 0) > (limit * 4) / 3)
    throw new GradingError("size");
  return { instructions, criteria, answer, reference };
}
