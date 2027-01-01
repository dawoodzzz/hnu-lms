import { scan } from "../../scanner.ts";
import { randomUUID } from "node:crypto";
import { mkdir, open, unlink, rename } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { extname, join, resolve } from "node:path";
import type { Request, Response } from "express";
import multer from "multer";
import yauzl from "yauzl";
import { config } from "../../config.ts";
import { ApiError, notFound } from "../../http.ts";

const directory = resolve(config.MATERIALS_DIR);
const MiB = 1024 * 1024;
const formats: Record<string, string> = {
  ".pdf": "application/pdf",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
};
const invalid = () => new ApiError(415, "Use a valid PDF, PPT, PPTX, MP4, WebM or MOV file.");

export function privatePath(key: string) {
  if (!/^[a-f0-9-]{36}$/.test(key)) throw notFound();
  return join(directory, key);
}
export async function discard(key: string | null | undefined, pending=false) {
  if (!key) return;
  try { const target=privatePath(key); await unlink(pending ? join(directory, ".incoming-"+key) : target); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") console.warn("Material storage cleanup pending.");
  }
}

// Multer streams directly to a private directory. Original names never form storage paths.
const receiver = (pdfOnly: boolean) => multer({
  storage: multer.diskStorage({
    destination: (_req, _file, done) => {
      mkdir(directory, { recursive: true, mode: 0o700 }).then(() => done(null, directory), err => done(err, ""));
    },
    filename: (_req, _file, done) => done(null, ".incoming-"+randomUUID()),
  }),
  defParamCharset: "utf8",
  limits: { files: 1, fileSize: (pdfOnly ? 50 : 512) * MiB + 1, fields: 9, fieldSize: pdfOnly ? 1024 * 1024 : 48 * 1024, parts: 11 },
  fileFilter: (_req, file, done) => {
    if (pdfOnly && extname(file.originalname).toLowerCase() !== ".pdf") return done(new ApiError(415, "Attach a PDF reference only."));
    if (!formats[extname(file.originalname).toLowerCase()]) return done(invalid());
    done(null, true);
  },
}).single("file");

const receiveFile = receiver(false);
const receivePdf = receiver(true);
export async function readUpload(req: Request, res: Response, pdfOnly = false) {
  if (!req.is("multipart/form-data")) return;
  const receive = pdfOnly ? receivePdf : receiveFile;
  await new Promise<void>((resolve, reject) => receive(req, res, (err: unknown) => {
    if (!err) return resolve();
    if (err instanceof ApiError) return reject(err);
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      return reject(new ApiError(413, pdfOnly ? "Reference PDFs must be at most 50 MB." : "Videos must be at most 512 MB."));
    }
    if (err instanceof Error && "code" in err && !(err instanceof multer.MulterError)) return reject(err);
    reject(new ApiError(400, "Check the fields and attach at most one file."));
  }));
}

// Inspect just the ZIP directory, without extracting user-supplied archive entries.
function isPresentation(path: string): Promise<boolean> {
  return new Promise(resolve => {
    yauzl.open(path, { lazyEntries: true }, (err, zip) => {
      if (err) return resolve(false);
      let types = false, slides = false;
      zip.on("error", () => { zip.close(); resolve(false); });
      zip.on("end", () => resolve(types && slides));
      if (zip.entryCount > 25000) { zip.close(); return resolve(false); }
      zip.on("entry", entry => {
        if (entry.fileName === "[Content_Types].xml") types = true;
        if (entry.fileName === "ppt/presentation.xml") slides = true;
        if (/vbaProject\.bin$/i.test(entry.fileName) || entry.isEncrypted()) {
          zip.close(); return resolve(false);
        }
        zip.readEntry();
      });
      zip.readEntry();
    });
  });
}

async function legacySlides(path: string) {
  const marker = Buffer.from("PowerPoint Document", "utf16le");
  let tail: Buffer = Buffer.alloc(0);
  for await (const part of createReadStream(path)) {
    const window = Buffer.concat([tail, part as Buffer]);
    if (window.includes(marker)) return true;
    tail = window.subarray(-marker.length);
  }
  return false;
}

export async function inspectUpload(file: Express.Multer.File) {
  const fileName = file.originalname.normalize("NFC").trim();
  const ext = extname(fileName).toLowerCase();
  const fileType = formats[ext];
  if (!fileType || ![fileType,"application/octet-stream"].includes(file.mimetype) || !file.size || fileName.length > 220 || /[\\/\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(fileName)) {
    throw invalid();
  }
  if (file.size > 512 * MiB) throw new ApiError(413, "Videos must be at most 512 MB.");
  if (!fileType.startsWith("video/") && file.size > 50 * MiB) {
    throw new ApiError(413, "Documents must be at most 50 MB.");
  }
  const reader = await open(file.path, "r");
  const bytes = Buffer.alloc(Math.min(file.size, 4096));
  try { await reader.read(bytes, 0, bytes.length, 0); }
  finally { await reader.close(); }
  const signature = bytes.toString("latin1");
  let ok = false;
  switch (ext) {
    case ".pdf": ok = signature.startsWith("%PDF-"); break;
    case ".pptx": ok = signature.startsWith("PK\x03\x04") && await isPresentation(file.path); break;
    case ".ppt": ok = bytes.subarray(0, 8).toString("hex") === "d0cf11e0a1b11ae1" && await legacySlides(file.path); break;
    case ".webm": ok = bytes.subarray(0, 4).toString("hex") === "1a45dfa3" && signature.includes("webm"); break;
    case ".mp4":
    case ".mov":
      ok = bytes.length >= 16 && signature.slice(4, 8) === "ftyp" &&
        /^(isom|iso[2-9]|mp4[12]|M4V |avc1|qt  |dash|MSNV|F4V )/.test(signature.slice(8, 12));
      break;
  }
  if (!ok) throw invalid();
  await scan(file.path);
  const fileKey=file.filename.slice(".incoming-".length);
  await rename(file.path,privatePath(fileKey));
  return { fileKey, fileName, fileType, fileSize: file.size };
}
