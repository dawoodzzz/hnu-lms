import { existsSync, lstatSync, realpathSync } from "node:fs";
import { resolve } from "node:path";

// The host operator owns the 0700 vault. Inside the database image pgBackRest
// runs as postgres and needs search permission to reach its own subdirectory.
// Use the image's group, without granting directory listing or write access.
export const prepareVaultAccess = `
  if ! gosu postgres test -x /vault; then
    chgrp postgres /vault
    chmod 0710 /vault
  fi
  gosu postgres test -x /vault
`;

// Never silently replace an unavailable configured storage location with an empty one.
export function liveStorageMode(env) {
  if (env.HNU_LOCAL_VAULT === "1" && !env.HNU_VAULT) return "local";
  if (!env.HNU_LOCAL_VAULT && env.HNU_VAULT) return "mount";
  throw Error("Choose local storage explicitly with HNU_LOCAL_VAULT=1 or supply an existing HNU_VAULT.");
}

export function checkLocalVault(root, dir, location, live = false) {
  const path = resolve(root, location);
  const base = resolve(dir, "vault");
  if (path !== base || !lstatSync(path).isDirectory() ||
      realpathSync(path) !== resolve(realpathSync(dir), "vault"))
    throw Error("Storage must be the profile's own local vault directory.");
  if (live && !existsSync(resolve(path, ".hnu-local-vault")))
    throw Error("Local storage marker missing. Check the volume before restarting.");
}
