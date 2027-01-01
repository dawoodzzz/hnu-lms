import { config, production } from "../../config.ts";
import { z } from "zod";

// Helwan National University campus, © OpenStreetMap contributors (ODbL).
// https://www.openstreetmap.org/way/1225604018 | https://www.openstreetmap.org/copyright
// Pairs are latitude, longitude. This public map is only a pilot until confirmed by HNU.
const pilot: [number, number][] = [
  [29.8713809, 31.3182467],
  [29.8713542, 31.3182665],
  [29.8713173, 31.3182938],
  [29.8713114, 31.3182834],
  [29.8712488, 31.3183295],
  [29.8712442, 31.3183212],
  [29.8708387, 31.3186162],
  [29.8708409, 31.31862],
  [29.8707742, 31.3186699],
  [29.8707791, 31.3186785],
  [29.870757, 31.3186952],
  [29.870715, 31.3187268],
  [29.870694, 31.3187417],
  [29.8706767, 31.3187544],
  [29.8706317, 31.3187876],
  [29.8706256, 31.3187768],
  [29.8705683, 31.3188188],
  [29.8705691, 31.3188541],
  [29.8698906, 31.3193446],
  [29.8697719, 31.3191468],
  [29.8697981, 31.3191247],
  [29.869515, 31.3186031],
  [29.8692992, 31.3182074],
  [29.8687893, 31.3173018],
  [29.8687731, 31.3172719],
  [29.8687634, 31.3172385],
  [29.868761, 31.3172034],
  [29.8687658, 31.3171687],
  [29.8687777, 31.3171363],
  [29.8691285, 31.3164019],
  [29.8691489, 31.3163675],
  [29.8691768, 31.3163343],
  [29.8692051, 31.3163072],
  [29.8692416, 31.3162806],
  [29.8695366, 31.3161272],
  [29.8695629, 31.3161084],
  [29.8695853, 31.3160837],
  [29.8696027, 31.3160542],
  [29.8702975, 31.3145937],
  [29.8703174, 31.314552],
  [29.8703428, 31.3145145],
  [29.870373, 31.3144822],
  [29.8704073, 31.3144557],
  [29.8704449, 31.3144359],
  [29.8704846, 31.3144232],
  [29.8705256, 31.3144179],
  [29.8705669, 31.3144202],
  [29.8706073, 31.31443],
  [29.8706458, 31.314447],
  [29.8706815, 31.3144709],
  [29.8707134, 31.314501],
  [29.8707409, 31.3145365],
  [29.8720512, 31.3169109],
  [29.8720717, 31.3169501],
  [29.8720848, 31.3169909],
  [29.872101, 31.3170572],
  [29.8721124, 31.3170908],
  [29.8721256, 31.3171235],
  [29.8721449, 31.3171685],
  [29.8721659, 31.3172163],
  [29.8722095, 31.3173062],
  [29.872238, 31.3173739],
  [29.8722717, 31.3174704],
  [29.8722444, 31.3174879],
  [29.872226, 31.3175001],
  [29.8722071, 31.317516],
  [29.8716673, 31.3180371],
  [29.8716449, 31.3180572],
  [29.8716213, 31.3180743],
  [29.8715249, 31.3181231],
  [29.8715279, 31.3181285],
  [29.87146, 31.3181781],
  [29.8714653, 31.3181877],
  [29.8714403, 31.3182059],
  [29.8714007, 31.3182347],
  [29.8713961, 31.3182262],
  [29.8713767, 31.3182392],
  [29.8713809, 31.3182467],
];
const point = z.tuple([
  z.number().min(-90).max(90),
  z.number().min(-180).max(180),
]);
const setting = config.ATTENDANCE_CAMPUS?.trim();
function boundary() {
  if (setting === "off") return null;
  if (!setting) return production ? null : pilot;
  if (setting === "confirmed-hnu") return pilot;
  try {
    const points = z.array(point).min(3).max(2000).parse(JSON.parse(setting));
    if (new Set(points.map((p) => p.join(","))).size < 3) return null;
    return points;
  } catch {
    return null;
  }
}
const outline = boundary();
export const campusStatus = !outline
  ? "DISABLED"
  : !setting
    ? "PILOT"
    : "CONFIGURED";
export const locationSchema = z.strictObject({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().positive().max(1e7),
  timestamp: z.number().int().positive(),
});

// Local metric projection is sufficient for a campus-scale polygon.
// Require the entire accuracy circle to fit inside the campus.
export function locate(fix: z.infer<typeof locationSchema>, now: number) {
  if (!outline) return "UNCERTAIN";
  if (now - fix.timestamp > 60000 || fix.timestamp - now > 10000)
    return "STALE";
  const scale = 111320 * Math.cos((fix.latitude * Math.PI) / 180);
  let inside = false,
    distance = Infinity;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [a, b] = outline[j]!,
      [c, d] = outline[i]!;
    const x = (b - fix.longitude) * scale,
      y = (a - fix.latitude) * 110574;
    const dx = (d - b) * scale,
      dy = (c - a) * 110574;
    if (!dx && !dy) continue;
    if (a > fix.latitude !== c > fix.latitude && x - (y * dx) / dy > 0)
      inside = !inside;
    const t = Math.max(
      0,
      Math.min(1, -(x * dx + y * dy) / (dx * dx + dy * dy)),
    );
    distance = Math.min(distance, Math.hypot(x + t * dx, y + t * dy));
  }
  if (distance <= fix.accuracy) return "UNCERTAIN";
  if (!inside) return "OUTSIDE";
  return fix.accuracy > 75 ? "UNCERTAIN" : "VERIFIED";
}
