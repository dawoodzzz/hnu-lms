import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "hnu-source-audit-"));
const image =
  "zricethezav/gitleaks:v8.24.3@sha256:e1b35e12a8c6fa8901f060459cfb6b2fc4c484d3afbe3b029733a3bbfab07055";
try {
  if (existsSync(join(root, ".git"))) {
    const files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" })
      .split("\0")
      .filter(Boolean);
    for (const file of files) {
      if (/(^|\/)(\.state|\.env(?!\.example)|.*\.key)(\/|$)/.test(file))
        throw Error("Private deployment file is tracked");
      cpSync(join(root, file), join(temp, file));
    }
  } else {
    for (const dir of ["backend", "frontend", "deploy", "docs", ".github", ".gitignore", ".dockerignore"]) {
      cpSync(join(root, dir), join(temp, dir), {
        recursive: true,
        filter: (src) =>
          !["node_modules", "dist", "storage", "test-results", ".state", ".env", ".git"].includes(
            basename(src),
          ) && !relative(root, src).replaceAll("\\", "/").startsWith("backend/src/generated"),
      });
    }
  }
  execFileSync(
    "docker",
    [
      "run",
      "--rm",
      "--network",
      "none",
      "--mount",
      "type=bind,source=" + temp + ",target=/scan,readonly",
      image,
      "dir",
      "--redact",
      "--no-banner",
      "/scan",
    ],
    { stdio: "inherit" },
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
