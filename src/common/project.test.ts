import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { projectOf } from "./project.ts";

const top = mkdtempSync(join(tmpdir(), "shared-browser-project-"));
after(() => rmSync(top, { recursive: true, force: true }));
const folder = (...path: string[]) => {
  const made = join(top, ...path);
  mkdirSync(made, { recursive: true });
  return made;
};

test("a folder of a repository belongs to it, and so does a worktree", () => {
  const repo = folder("repo");
  folder("repo", ".git", "worktrees", "fix");
  const worktree = folder("fix");
  writeFileSync(join(worktree, ".git"), `gitdir: ${repo.replaceAll("\\", "/")}/.git/worktrees/fix\n`);
  assert.equal(projectOf(folder("repo", "apps", "web")), repo.toLowerCase());
  assert.equal(projectOf(repo), repo.toLowerCase());
  assert.equal(projectOf(folder("fix", "apps")), repo.toLowerCase());
});

test("a submodule is a project of its own, like a folder without git", () => {
  const sub = folder("repo", "sub");
  writeFileSync(join(sub, ".git"), "gitdir: ../.git/modules/sub\n");
  assert.equal(projectOf(sub), sub.toLowerCase());
  const plain = folder("plain", "notes");
  assert.equal(projectOf(plain), plain.toLowerCase());
  assert.equal(projectOf(homedir()), homedir().toLowerCase());
});
