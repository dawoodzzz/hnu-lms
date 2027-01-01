import { existsSync, readFileSync } from "node:fs";
import { localPort } from "./profiles.mjs";

// A local password reset never replaces the long secret used to seed an empty database.
export function localDemoLogin(project, origin) {
  if (!["demo", "team"].includes(project) || origin !== "https://localhost:" + localPort(project)) return null;
  const file = new URL("./.state/" + project + "/settings/demo-login", import.meta.url);
  if (!existsSync(file)) return null;
  const value = readFileSync(file, "utf8").trim();
  if (!value || /[|\r\n]/.test(value)) throw Error("Invalid local demo sign-in file.");
  return value;
}
