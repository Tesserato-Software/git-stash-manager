import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type {
  CreateStashOptions,
  CreateStashResult,
  GitStashDetails,
  GitStashEntry,
  StashActionKind,
  StashActionResult
} from "../types/stash";
import {
  isMergeConflictOutput,
  isValidStashRef,
  parseStashList,
  parseStashStat
} from "./stashParser";

const execFileAsync = promisify(execFile);

/** Raised for Git failures so the host can surface a clean, user-facing message. */
export class GitError extends Error {
  constructor(
    message: string,
    readonly details?: string
  ) {
    super(message);
    this.name = "GitError";
  }
}

/**
 * Run a Git command via execFile (no shell), with arguments passed as an array.
 * Never interpolate user input into a shell string.
 */
async function runGit(args: string[], cwd: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync("git", args, {
      cwd,
      maxBuffer: 32 * 1024 * 1024
    });
    return stdout;
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { stderr?: string };
    if (err.code === "ENOENT") {
      throw new GitError(
        "Git executable not found. Make sure Git is installed and available on your PATH."
      );
    }
    const stderr = typeof err.stderr === "string" ? err.stderr.trim() : "";
    throw new GitError(
      `Git command failed: git ${args.join(" ")}`,
      stderr || err.message
    );
  }
}

/** Check whether `cwd` is inside a Git working tree. */
export async function isGitRepository(cwd: string): Promise<boolean> {
  try {
    const out = await runGit(["rev-parse", "--is-inside-work-tree"], cwd);
    return out.trim() === "true";
  } catch {
    return false;
  }
}

/** List all stashes in the repository at `cwd`. */
export async function listStashes(cwd: string): Promise<GitStashEntry[]> {
  const output = await runGit(["stash", "list"], cwd);
  return parseStashList(output);
}

/** Load the stat summary and full patch for a single stash. */
export async function getStashDetails(ref: string, cwd: string): Promise<GitStashDetails> {
  if (!isValidStashRef(ref)) {
    throw new GitError(`Invalid stash reference: ${ref}`);
  }

  const statRaw = await runGit(["stash", "show", ref, "--stat"], cwd);
  const patchRaw = await runGit(["stash", "show", ref, "--patch"], cwd);

  return {
    ref,
    statRaw,
    patchRaw,
    files: parseStashStat(statRaw)
  };
}

/** Apply a stash onto the working tree, keeping the stash (`git stash apply`). */
export async function applyStash(ref: string, cwd: string): Promise<StashActionResult> {
  return runStashApply("apply", ref, cwd);
}

/** Apply a stash and remove it if it applies cleanly (`git stash pop`). */
export async function popStash(ref: string, cwd: string): Promise<StashActionResult> {
  return runStashApply("pop", ref, cwd);
}

/**
 * Run `git stash apply|pop <ref>`. A merge conflict is reported as a distinct,
 * non-fatal outcome (the changes were applied with markers), while a genuine
 * blocker — where Git applied nothing — surfaces as a GitError.
 */
async function runStashApply(
  action: StashActionKind,
  ref: string,
  cwd: string
): Promise<StashActionResult> {
  if (!isValidStashRef(ref)) {
    throw new GitError(`Invalid stash reference: ${ref}`);
  }

  try {
    const { stdout, stderr } = await execFileAsync("git", ["stash", action, ref], {
      cwd,
      maxBuffer: 32 * 1024 * 1024
    });
    return { ref, action, outcome: "applied", output: `${stdout}${stderr}`.trim() };
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string };
    if (err.code === "ENOENT") {
      throw new GitError(
        "Git executable not found. Make sure Git is installed and available on your PATH."
      );
    }
    const combined = `${err.stdout ?? ""}\n${err.stderr ?? ""}`;
    if (isMergeConflictOutput(combined)) {
      return { ref, action, outcome: "conflict", output: combined.trim() };
    }
    const stderr = typeof err.stderr === "string" ? err.stderr.trim() : "";
    throw new GitError(
      `Git command failed: git stash ${action} ${ref}`,
      stderr || err.message
    );
  }
}

/**
 * Create a new stash from the current changes (`git stash push`). Returns
 * `created: false` when there was nothing to stash, which Git reports via
 * "No local changes to save" with a zero exit code (not an error).
 */
export async function createStash(
  cwd: string,
  options: CreateStashOptions
): Promise<CreateStashResult> {
  const args = ["stash", "push"];
  if (options.keepIndex) {
    args.push("--keep-index");
  }
  if (options.includeUntracked) {
    args.push("--include-untracked");
  }
  const message = options.message?.trim();
  if (message) {
    // `-m` terminates option parsing for the message, and execFile passes it as
    // a single argv entry, so no shell quoting/injection is possible.
    args.push("-m", message);
  }

  const output = await runGit(args, cwd);
  return { created: !/No local changes to save/i.test(output), output: output.trim() };
}

/** Permanently delete a single stash (`git stash drop <ref>`). Destructive. */
export async function dropStash(ref: string, cwd: string): Promise<string> {
  if (!isValidStashRef(ref)) {
    throw new GitError(`Invalid stash reference: ${ref}`);
  }
  const output = await runGit(["stash", "drop", ref], cwd);
  return output.trim();
}

/** Permanently delete every stash in the repository (`git stash clear`). Destructive. */
export async function clearStashes(cwd: string): Promise<void> {
  await runGit(["stash", "clear"], cwd);
}
