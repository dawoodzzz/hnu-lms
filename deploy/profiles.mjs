// Indexes determine existing ports and subnets. Only append new profiles.
export const profiles = ["demo", "rehearsal", "live", "ci", "security", "validation", "team", "drill", "review", "acceptance", "launch", "showcase"];
export const localPort = (name) => {
  if (name === "live" || !profiles.includes(name)) throw Error("Choose a local deployment profile.");
  if (name === "showcase") return 18454;
  return 8443 + profiles.indexOf(name);
};

export function checkShowcaseSettings(settings) {
  const expected = {
    MODE: "staging", DATABASE: "hnu_pilot", DIR: "./.state/showcase",
    VAULT_MODE: "local", VAULT: "./.state/showcase/vault", BIND_HOST: "127.0.0.1",
    TLS_PORT: String(localPort("showcase")), MAIL_PORT: String(18026 + profiles.indexOf("showcase")),
    EDGE_IP: "172.29.81.10", EDGE_NET: "172.29.81.0/24", DOMAINS: "hnu.test",
    SMTP_HOST: "mail", SMTP_PORT: "1025", SMTP_USER: "", GRADING_OFFLINE: "true",
  };
  for (const [key, value] of Object.entries(expected))
    if (settings[key] !== value) throw Error("Unsafe showcase setting: " + key);
  if (typeof settings.ORIGIN !== "string" ||
      !/^https:\/\/[a-z0-9][a-z0-9-]{0,61}[a-z0-9]\.trycloudflare\.com$/.test(settings.ORIGIN))
    throw Error("Expected the exact temporary Cloudflare HTTPS origin.");
}

export function checkLaunchSettings(settings) {
  const fixed = {
    MODE: "production", DATABASE: "hnu_live", DIR: "./.state/launch",
    VAULT_MODE: "local", VAULT: "./.state/launch/vault", BIND_HOST: "127.0.0.1",
    TLS_PORT: String(localPort("launch")), MAIL_PORT: String(18026 + profiles.indexOf("launch")),
    ORIGIN: "https://portal.hnu.internal:" + localPort("launch"), DOMAINS: "hnu.internal",
    SMTP_HOST: "mail.hnu.internal", SMTP_PORT: "1025", SMTP_USER: "",
    SMTP_FROM: "no-reply@hnu.internal", ALERT_TO: "alerts@hnu.internal",
    GRADING_OFFLINE: "true", ATTENDANCE_CAMPUS: "off",
  };
  for (const [key, value] of Object.entries(fixed))
    if (settings[key] !== value) throw Error("Unsafe local launch setting: " + key);
}

// The review VM accepts browser requests only from its own private Serve address.
// Keep its Docker ports on loopback even when a private hostname is configured.
export function reviewOrigin(host) {
  if (typeof host !== "string" ||
      !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.ts\.net$/.test(host))
    throw Error("Set HNU_REVIEW_HOST to the machine's private DNS name (without a scheme, port or path).");
  return "https://" + host;
}

export function checkReviewSettings(settings) {
  // Windows can reserve the entire range around 8451 for virtual networking.
  const allowedPorts = [String(localPort("review")), "18451"];
  if (settings.ORIGIN !== reviewOrigin(new URL(settings.ORIGIN).hostname) ||
      settings.DIR !== "./.state/review" || settings.BIND_HOST !== "127.0.0.1" ||
      !allowedPorts.includes(settings.TLS_PORT) || settings.GRADING_OFFLINE !== "true" ||
      settings.SMTP_HOST !== "mail" || settings.SMTP_PORT !== "1025" ||
      settings.DOMAINS !== "hnu.test" || settings.SMTP_USER !== "" || settings.VAULT_MODE !== "local")
    throw Error("Unsafe private review configuration.");
}
