import { readFileSync, writeFileSync, renameSync, chmodSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { checkCertificate } from "./live-check.mjs";

// Docker file secrets bind a particular inode. Recreate the two readers after replacing the pair.
export async function renewWebCertificate(dir, domain, chain, key, reload) {
  if (!chain || !key) throw Error("Supply HNU_CERT and HNU_KEY from the certificate renewal job.");
  const crt = resolve(dir,"settings/web.crt");
  const privateKey = resolve(dir,"settings/web.key");
  const before = [readFileSync(crt),readFileSync(privateKey)];
  const after = [readFileSync(chain),readFileSync(key)];
  checkCertificate(chain,key,domain);
  function replace(file,bytes) {
    const stage = file + "." + randomUUID();
    writeFileSync(stage,bytes,{flag:"wx",mode:0o600});
    // The parent directory is 0700. The unprivileged web container needs its mounted file.
    chmodSync(stage,0o644);
    renameSync(stage,file);
  }
  try {
    replace(crt,after[0]);
    replace(privateKey,after[1]);
    checkCertificate(crt,privateKey,domain);
    await reload();
  } catch (error) {
    replace(crt,before[0]);
    replace(privateKey,before[1]);
    await reload();
    throw error;
  }
}
