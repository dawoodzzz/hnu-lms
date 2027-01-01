import { mkdtempSync } from "node:fs";
import { readdir, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Load before the app so even failing test uploads stay outside development storage.
const directory = mkdtempSync(join(tmpdir(), "hnu-material-test-"));
process.env.MATERIALS_DIR = directory;
export const storedFiles = () => readdir(directory);
export async function cleanupMaterials() {
  for (const name of await storedFiles()) await unlink(join(directory, name));
  await rmdir(directory);
}

export async function teachBothGroups(db) {
  const [a, b] = await db.offering.findMany({
    where: { course: { code: "CSE101" }, state: "OPEN" }, orderBy: { code: "asc" },
  });
  await db.offering.update({ where: { id: b.id }, data: { doctorId: a.doctorId } });
  return [a, b];
}
