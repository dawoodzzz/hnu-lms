import { readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { X509Certificate } from "node:crypto";
import { localDemoLogin } from "./local-demo-login.mjs";
const root = new URL("./.state/demo/", import.meta.url);
const read = (f) => readFileSync(new URL(f, root), "utf8").trim();
const config = parseEnv(read("release.env"));
if (config.MODE !== "staging" || config.DATABASE !== "hnu_pilot" || config.BIND_HOST !== "127.0.0.1")
  throw Error("Local demo only");
const lines = [
  "جامعة حلوان الأهلية | تجربة إعدادي هندسة",
  "دي حسابات افتراضية للتجربة على جهازك فقط. احتفظ بالملف على الجهاز.",
  config.ORIGIN + "/login",
  "",
  "كلمة المرور التجريبية لكل الحسابات التالية",
  localDemoLogin("demo", config.ORIGIN) ?? read("settings/demo"),
  "",
  "طالب في الشعبة A",
  "ise.pilot.st01@hnu.test",
  "طالب في الشعبة B",
  "ise.pilot.st21@hnu.test",
  "أول دخول لكل أدمن محتاج ربط تطبيق المصادقة ومسح رمز QR ثم حفظ أكواد الاسترداد الثمانية في مكان آمن.",
  "أدمن هندسة",
  "ise.pilot.fa1@hnu.test",
  "سوبر أدمن",
  "ise.pilot.sa@hnu.test",
  "دكتور رياضيات للشعبتين",
  "ise.pilot.d2@hnu.test",
  "معيد سكشن A1",
  "ise.pilot.taa1@hnu.test",
  "",
  "لتجربة التسجيل افتح حساب الطالب الأول، واطلب مادة Mechanics من Registration.",
  "افتح نافذة خاصة وسجّل بحساب أدمن هندسة. من Requests اعتمد طلب 2026-01-03-00001.",
  "ارجع للطالب واضغط Refresh. هتزيد الساعات من 10 إلى 13 ويظهر المقرر في الجدول.",
  "",
  "البريد التجريبي المحلي",
  "http://127.0.0.1:" + config.MAIL_PORT,
  "بصمة شهادة HTTPS المحلية بصيغة SHA-256",
  new X509Certificate(read("settings/web.crt")).fingerprint256,
];
writeFileSync(new URL("Accounts.txt", root), "\ufeff" + lines.join("\r\n") + "\r\n", { mode: 0o600 });
