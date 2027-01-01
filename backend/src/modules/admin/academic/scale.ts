// Project default for a faculty that has no grading bands yet.
export const scale: [string, number?, number?][] = [
  ["A+", 97, 4],
  ["A", 93, 4],
  ["A-", 89, 3.7],
  ["B+", 84, 3.3],
  ["B", 80, 3],
  ["B-", 76, 2.7],
  ["C+", 73, 2.3],
  ["C", 70, 2],
  ["C-", 67, 1.7],
  ["D+", 64, 1.3],
  ["D", 60, 1],
  ["F", 0, 0],
  ["IC"],
  ["W"],
  ["DE"],
  ["CO"],
  ["Abs"],
];
export function defaultBands(facultyId: string) {
  return scale.map(([code, minPct, points = 0]) => ({
    facultyId,
    version: 1,
    code,
    minPct: minPct ?? null,
    points,
    passes: minPct === undefined ? null : code !== "F",
    gpaMode: minPct === undefined ? ("PENDING" as const) : ("COUNT" as const),
  }));
}
