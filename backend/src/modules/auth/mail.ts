import nodemailer from "nodemailer";
import { config, production } from "../../config.ts";
import type { TokenPurpose } from "../../generated/prisma/client.ts";

export type Mailer = (to: string, purpose: TokenPurpose, code: string) => Promise<void>;

export function transport() {
  return nodemailer.createTransport({
    host: config.SMTP_HOST, port: config.SMTP_PORT, secure: config.SMTP_PORT === 465,
    requireTLS: production && config.SMTP_PORT !== 465,
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10000,
    auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASSWORD } : undefined,
  });
}
export function createMailer(): Mailer {
  const smtp = transport();
  return async (to, purpose, code) => {
    const action = purpose === "ACTIVATION" ? "activate your account" : "reset your password";
    await smtp.sendMail({
      from: config.SMTP_FROM, to, subject: "HNU — " + action,
      text: "Use code " + code + " to " + action + ". It expires in 10 minutes.\n" +
        "If you did not request this, ignore this message. Never share this code.",
    });
  };
}
