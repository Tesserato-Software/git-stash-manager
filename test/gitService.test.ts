import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import {
  GitError,
  applyStash,
  clearStashes,
  createStash,
  dropStash,
  listStashes,
  popStash
} from "../src/extension/git/gitService";

// Integration tests: these exercise the real `git` binary against throwaway
// repositories, which is the only meaningful way to verify apply/pop and the
// conflict-vs-blocker distinction end to end.

const tempDirs: string[] = [];

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" });
}

/** Create an initialized repo with one committed file and return its path. */
function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "gsm-test-"));
  tempDirs.push(dir);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "test@example.com");
  git(dir, "config", "user.name", "Test");
  writeFileSync(join(dir, "a.txt"), "line1\nline2\nline3\n");
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "init");
  return dir;
}

function readFile(dir: string, name: string): string {
  return readFileSync(join(dir, name), "utf8");
}

before(() => {
  // Fail fast with a clear message if git is unavailable in the environment.
  execFileSync("git", ["--version"]);
});

after(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("applyStash applies the changes and keeps the stash", async () => {
  const dir = makeRepo();
  writeFileSync(join(dir, "a.txt"), "line1\nCHANGED\nline3\n");
  git(dir, "stash");

  const result = await applyStash("stash@{0}", dir);

  assert.equal(result.outcome, "applied");
  assert.equal(result.action, "apply");
  assert.ok(readFile(dir, "a.txt").includes("CHANGED"));
  assert.equal((await listStashes(dir)).length, 1, "apply must keep the stash");
});

test("popStash applies the changes and removes the stash", async () => {
  const dir = makeRepo();
  writeFileSync(join(dir, "a.txt"), "line1\nCHANGED\nline3\n");
  git(dir, "stash");

  const result = await popStash("stash@{0}", dir);

  assert.equal(result.outcome, "applied");
  assert.equal(result.action, "pop");
  assert.ok(readFile(dir, "a.txt").includes("CHANGED"));
  assert.equal((await listStashes(dir)).length, 0, "pop must remove the stash");
});

test("a conflicting pop is reported as a conflict and keeps the stash", async () => {
  const dir = makeRepo();
  writeFileSync(join(dir, "a.txt"), "line1\nSTASHED\nline3\n");
  git(dir, "stash");
  // Diverge the same line in a commit so the stash cannot merge cleanly.
  writeFileSync(join(dir, "a.txt"), "line1\nCOMMITTED\nline3\n");
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "diverge");

  const result = await popStash("stash@{0}", dir);

  assert.equal(result.outcome, "conflict");
  assert.ok(readFile(dir, "a.txt").includes("<<<<<<<"), "conflict markers written");
  assert.equal((await listStashes(dir)).length, 1, "pop keeps the stash on conflict");
});

test("a blocked apply throws a GitError rather than reporting a conflict", async () => {
  const dir = makeRepo();
  writeFileSync(join(dir, "a.txt"), "line1\nSTASHED\nline3\n");
  git(dir, "stash");
  // An uncommitted change to the same line blocks apply entirely: nothing is
  // applied, so this must surface as an error, not a (non-fatal) conflict.
  writeFileSync(join(dir, "a.txt"), "line1\nDIRTY\nline3\n");

  await assert.rejects(() => applyStash("stash@{0}", dir), GitError);
});

test("rejects an invalid stash reference before touching Git", async () => {
  const dir = makeRepo();
  await assert.rejects(() => applyStash("HEAD; rm -rf /", dir), GitError);
  await assert.rejects(() => popStash("not-a-ref", dir), GitError);
});

test("createStash stashes tracked changes with a message", async () => {
  const dir = makeRepo();
  writeFileSync(join(dir, "a.txt"), "line1\nWIP\nline3\n");

  const result = await createStash(dir, {
    message: "my work in progress",
    includeUntracked: false,
    keepIndex: false
  });

  assert.equal(result.created, true);
  const stashes = await listStashes(dir);
  assert.equal(stashes.length, 1);
  assert.ok(stashes[0].message.includes("my work in progress"));
  // Working tree is restored to HEAD.
  assert.ok(!readFile(dir, "a.txt").includes("WIP"));
});

test("createStash reports created=false when there is nothing to stash", async () => {
  const dir = makeRepo();
  const result = await createStash(dir, { includeUntracked: false, keepIndex: false });
  assert.equal(result.created, false);
  assert.equal((await listStashes(dir)).length, 0);
});

test("createStash with includeUntracked stashes a new untracked file", async () => {
  const dir = makeRepo();
  writeFileSync(join(dir, "new.txt"), "brand new\n");

  // Without the flag there is nothing tracked to stash.
  const withoutFlag = await createStash(dir, { includeUntracked: false, keepIndex: false });
  assert.equal(withoutFlag.created, false);

  const withFlag = await createStash(dir, { includeUntracked: true, keepIndex: false });
  assert.equal(withFlag.created, true);
  assert.equal((await listStashes(dir)).length, 1);
});

test("dropStash removes the specified stash", async () => {
  const dir = makeRepo();
  writeFileSync(join(dir, "a.txt"), "first change\n");
  git(dir, "stash");
  writeFileSync(join(dir, "a.txt"), "second change\n");
  git(dir, "stash");
  assert.equal((await listStashes(dir)).length, 2);

  await dropStash("stash@{0}", dir);

  assert.equal((await listStashes(dir)).length, 1);
});

test("clearStashes removes every stash", async () => {
  const dir = makeRepo();
  for (const content of ["one\n", "two\n", "three\n"]) {
    writeFileSync(join(dir, "a.txt"), content);
    git(dir, "stash");
  }
  assert.equal((await listStashes(dir)).length, 3);

  await clearStashes(dir);

  assert.equal((await listStashes(dir)).length, 0);
});
