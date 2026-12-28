import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const data = mkdtempSync(join(tmpdir(), "shared-browser-token-"));
process.env.SHARED_BROWSER_DATA = data;
const { localToken, sameToken } = await import("./token.ts");
after(() => rmSync(data, { recursive: true, force: true }));

test("an empty or broken token file is replaced, and an empty token opens nothing", () => {
  writeFileSync(join(data, "token"), "");
  const token = localToken();
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.equal(localToken(), token);
  assert.deepEqual(readdirSync(data), ["token"]);
  assert.equal(sameToken(undefined, ""), false);
  assert.equal(sameToken(token, token), true);
});
