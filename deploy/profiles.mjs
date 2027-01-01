// Indexes determine existing ports and subnets. Only append new profiles.
export const profiles = ["demo", "rehearsal", "live", "ci", "security", "validation", "team", "drill", "review"];
export const localPort = (name) => {
  if (name === "live" || !profiles.includes(name)) throw Error("Choose a local deployment profile.");
  return 8443 + profiles.indexOf(name);
};

// The review VM accepts browser requests only from its own private Serve address.
// Keep its Docker ports on loopback even when a private hostname is configured.
export function reviewOrigin(host) {
  if (typeof host !== "string" ||
      !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.ts\.net$/.test(host))
    throw Error("Set HNU_REVIEW_HOST to the machine's private DNS name (without a scheme, port or path).");
  return "https://" + host;
}

export function checkReviewSettings(settings) {
  if (settings.ORIGIN !== reviewOrigin(new URL(settings.ORIGIN).hostname) ||
      settings.DIR !== "./.state/review" || settings.BIND_HOST !== "127.0.0.1" ||
      settings.TLS_PORT !== String(localPort("review")) || settings.GRADING_OFFLINE !== "true" ||
      settings.SMTP_HOST !== "mail" || settings.SMTP_PORT !== "1025" ||
      settings.DOMAINS !== "hnu.test" || settings.SMTP_USER !== "" || settings.VAULT_MODE !== "local")
    throw Error("Unsafe private review configuration.");
}
