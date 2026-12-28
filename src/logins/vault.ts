import { execFile } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { paths } from "../common/config.ts";

type Direction = "Protect" | "Unprotect";

/** Windows ties the result to this user account, so a copied file cannot be opened elsewhere. */
function dpapi(direction: Direction, data: Buffer): Promise<Buffer> {
  if (process.platform !== "win32") throw new Error("Saved logins need Windows (DPAPI)");
  const script =
    "Add-Type -AssemblyName System.Security;" +
    "$b=[Convert]::FromBase64String([Console]::In.ReadToEnd());" +
    `[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${direction}($b,$null,'CurrentUser'))`;
  return new Promise((resolve, reject) => {
    const child = execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true }, (error, stdout) =>
      error ? reject(new Error(`DPAPI ${direction} failed`)) : resolve(Buffer.from(stdout.trim(), "base64")),
    );
    child.stdin!.end(data.toString("base64"));
  });
}

let masterKey: Promise<Buffer> | undefined;

async function loadMasterKey(): Promise<Buffer> {
  if (existsSync(paths.masterKey)) return dpapi("Unprotect", readFileSync(paths.masterKey));
  const key = randomBytes(32);
  writeFileSync(paths.masterKey, await dpapi("Protect", key), { flag: "wx" });
  return key;
}

function key(): Promise<Buffer> {
  masterKey ??= loadMasterKey().catch((error) => {
    masterKey = undefined;
    throw error;
  });
  return masterKey;
}

export async function seal(text: string): Promise<Buffer> {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", await key(), iv);
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

export async function unseal(data: Buffer): Promise<string> {
  const decipher = createDecipheriv("aes-256-gcm", await key(), data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8");
}
