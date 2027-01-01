import type { ErrorRequestHandler } from "express";
import { z } from "zod";
import { Prisma } from "./generated/prisma/client.ts";
import { domains } from "./config.ts";
import type { ApiFailure } from "./contracts/api.ts";

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export const forbidden = () => new ApiError(403, "Insufficient permission.");
export const notFound = () => new ApiError(404, "Resource not found.");
export const unauthorized = () => new ApiError(401, "Sign in again.");
export const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
export const universityEmail = email.refine(v => domains.has(v.split("@")[1] ?? ""), "Use a university email.");
export const uuid = z.uuid();
export const pagination = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
}).transform(({ limit, offset }) => ({ take: limit, skip: offset }));

const errorCodes: Record<number, ApiFailure["code"]> = {
  400: "INVALID_REQUEST", 401: "UNAUTHORIZED", 403: "FORBIDDEN", 404: "NOT_FOUND",
  409: "CONFLICT", 413: "PAYLOAD_TOO_LARGE", 415: "UNSUPPORTED_MEDIA_TYPE", 429: "RATE_LIMITED",
};

export function failure(status: number, error: string, fields?: string[]): ApiFailure {
  return { code: errorCodes[status] ?? "INTERNAL_ERROR", error, ...(fields?.length ? { fields } : {}) };
}

export const errors: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof z.ZodError) {
    const fields = error.issues.map(i => i.path.join(".")).filter(Boolean);
    res.status(400).json(failure(400, "Invalid input.", [...new Set(fields)]));
    return;
  }
  if (error instanceof ApiError) {
    res.status(error.status).json(failure(error.status, error.message));
    return;
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2025") { res.status(404).json(failure(404, "Resource not found.")); return; }
    if (["P2002", "P2003", "P2004", "P2034"].includes(error.code)) {
      res.status(409).json(failure(409, "Conflicting record or concurrent update."));
      return;
    }
  }
  if (error.status === 413 || error.status === 415 || error.status === 400) {
    res.status(error.status).json(failure(error.status, "Invalid request body or size."));
    return;
  }
  // Prisma errors can contain query parameters. Do not log bodies, tokens or credentials.
  console.error("Request failed", res.get("X-Request-ID"));
  res.status(500).json(failure(500, "Internal server error."));
};
