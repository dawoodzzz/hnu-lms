import { X509Certificate, createPrivateKey } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { isIP } from "node:net";
import { resolve } from "node:path";

const forbidden = /(^|\.)(localhost|test|example|invalid|internal|local|ts\.net|example\.(org|net|com))$/i;
const host = value => typeof value === "string" && value.length <= 253 && !isIP(value) &&
  !forbidden.test(value) && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(value);
const mailbox = value => typeof value === "string" && /^[a-z0-9._%+-]+@[^@]+$/i.test(value) &&
  host(value.split("@")[1]);

export function checkLiveInputs(input) {
  const required = ["DOMAIN", "CERT", "KEY", "SMTP_HOST", "DOMAINS", "ALERT_TO", "FROM"];
  const missing = required.map(key => "HNU_" + key).filter(key => !input[key]);
  if (missing.length) throw Error("Missing live settings: " + missing.join(", "));
  if (!host(input.HNU_DOMAIN) || input.HNU_DOMAIN !== input.HNU_DOMAIN.toLowerCase() ||
      !host(input.HNU_SMTP_HOST) || !input.HNU_DOMAINS.split(",").every(x => host(x.trim())))
    throw Error("Use real DNS names and university domains. Local, review and test names are blocked.");
  if (!mailbox(input.HNU_FROM) || !mailbox(input.HNU_ALERT_TO))
    throw Error("Set a valid sender and alert mailbox.");
  const port = input.HNU_SMTP_PORT || "587";
  if (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535 ||
      Boolean(input.HNU_SMTP_USER) !== Boolean(input.HNU_SMTP_PASSWORD?.trim()))
    throw Error("Invalid mail port or incomplete SMTP credentials.");
}

export function checkCertificate(certPath, keyPath, domain, trusted = true) {
  const cert = new X509Certificate(readFileSync(certPath));
  const key = createPrivateKey({key:readFileSync(keyPath),passphrase:""});
  if (!cert.checkPrivateKey(key) || !cert.checkHost(domain, {subject:"never"}) || cert.ca)
    throw Error("Certificate, hostname and private key must match.");
  if (Date.parse(cert.validFrom) > Date.now() || Date.parse(cert.validTo) <= Date.now() + 14*86400000)
    throw Error("Certificate not yet valid or expires within 14 days.");
  if (trusted) {
    try {
      execFileSync("openssl", ["verify","-purpose","sslserver","-verify_hostname",domain,
        "-untrusted",certPath,certPath], {stdio:"ignore"});
    } catch { throw Error("The TLS chain is incomplete or untrusted on this host."); }
  }
  return cert.validTo;
}

export function checkLiveDirectory(dir, settings) {
  const file = name => resolve(dir, name);
  const read = name => readFileSync(file(name), "utf8").trim();
  const site = new URL(settings.ORIGIN);
  if (settings.MODE !== "production" || settings.DATABASE !== "hnu_live" ||
      settings.DIR !== "./.state/live" || settings.ORIGIN !== "https://" + site.hostname ||
      settings.TLS_PORT !== "443" || settings.BIND_HOST !== "0.0.0.0" ||
      !["true","false"].includes(settings.GRADING_OFFLINE) ||
      ["settings/demo","settings/demo-login","Accounts.txt","Team-Accounts.txt"].some(p=>existsSync(file(p))))
    throw Error("Live profile is inconsistent or includes pilot credentials.");
  for (const name of [".","keys","settings"]) {
    const entry = lstatSync(file(name));
    if (!entry.isDirectory() || (entry.mode & 0o077)) throw Error("Live state directories must be private.");
  }
  const credentials = ["owner","runtime","auth","migrator","mfa","grading"].map(k=>"settings/"+k)
    .concat(["keys/archive","keys/files-pass"]);
  const secrets = credentials.map(name => {
    const value = read(name);
    if (!lstatSync(file(name)).isFile() || !/^[a-f0-9]{64,80}$/.test(value))
      throw Error("Invalid release credential: " + name);
    return value;
  });
  if (new Set(secrets).size !== secrets.length) throw Error("Release credentials must be independent.");
  checkLiveInputs({
    HNU_DOMAIN:site.hostname, HNU_CERT:file("settings/web.crt"), HNU_KEY:file("settings/web.key"),
    HNU_SMTP_HOST:settings.SMTP_HOST, HNU_SMTP_PORT:settings.SMTP_PORT,
    HNU_SMTP_USER:settings.SMTP_USER, HNU_SMTP_PASSWORD:read("settings/smtp"),
    HNU_DOMAINS:settings.DOMAINS, HNU_FROM:settings.SMTP_FROM, HNU_ALERT_TO:settings.ALERT_TO,
  });
  checkCertificate(file("settings/web.crt"), file("settings/web.key"), site.hostname);
  checkCertificate(file("settings/db.crt"), file("settings/db.key"), "db", false);
  execFileSync("openssl",["verify","-CAfile",file("settings/ca.crt"),file("settings/db.crt")],{stdio:"ignore"});
}

export function checkPromotion(manifest, version, images) {
  const required = ["api","db","web","grader","migrations"];
  if (manifest.version !== version || !manifest.images || Object.keys(manifest.images).length !== required.length ||
    !required.every(s=>/^sha256:[a-f0-9]{64}$/.test(images[s]) && images[s] === manifest.images[s]))
    throw Error("Use the exact five release images tested in the local rehearsal.");
}
