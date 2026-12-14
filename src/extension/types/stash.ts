// Shared data types used by both the extension host and the React webview.
// Keep these simple; add complexity only when a feature requires it.

export type GitStashEntry = {
  /** Full stash reference, e.g. "stash@{0}". */
  ref: string;
  /** Numeric index parsed from the reference, e.g. 0. */
  index: number;
  /** Branch the stash was created on, when it can be parsed. */
  branch?: string;
  /** Remaining human-readable stash description. */
  message: string;
  /** Full original line from `git stash list`. */
  raw: string;
};

export type GitStashChangedFile = {
  path: string;
  insertions?: number;
  deletions?: number;
  /** Original line from `git stash show --stat`. */
  raw: string;
};

export type GitStashDetails = {
  ref: string;
  /** Raw output of `git stash show <ref> --stat`. */
  statRaw: string;
  /** Raw output of `git stash show <ref> --patch`. */
  patchRaw: string;
  /** Parsed changed files; falls back to raw lines when parsing is incomplete. */
  files: GitStashChangedFile[];
};

// Structured diff types. Lines are kept in their original order so the webview
// can render both a unified (GitHub-style) and a side-by-side (split) view from
// the same data.

export type DiffLineType = "context" | "addition" | "deletion";

export type DiffLine = {
  type: DiffLineType;
  content: string;
  /** Line number in the old file (present for context and deletion lines). */
  oldLine?: number;
  /** Line number in the new file (present for context and addition lines). */
  newLine?: number;
};

export type DiffHunk = {
  /** Full `@@ ... @@` header line. */
  header: string;
  /** Optional section heading Git appends after the `@@` markers. */
  heading: string;
  lines: DiffLine[];
};

export type DiffFile = {
  oldPath?: string;
  newPath?: string;
  isBinary?: boolean;
  hunks: DiffHunk[];
};

export type ParsedDiff = {
  files: DiffFile[];
};

// Applying a stash to the working tree.

/** Whether a stash is applied and kept (`apply`) or applied and removed (`pop`). */
export type StashActionKind = "apply" | "pop";

/**
 * Outcome of an apply/pop:
 * - "applied"  — the changes went in cleanly.
 * - "conflict" — the changes were applied but produced merge conflicts. Git
 *   leaves conflict markers in the working tree and (for `pop`) keeps the stash.
 */
export type StashActionOutcome = "applied" | "conflict";

export type StashActionResult = {
  ref: string;
  action: StashActionKind;
  outcome: StashActionOutcome;
  /** Combined Git stdout/stderr, useful for surfacing conflict details. */
  output: string;
};

// Options for creating a new stash (`git stash push`).
export type CreateStashOptions = {
  message?: string;
  /** Include untracked files (`--include-untracked`). */
  includeUntracked: boolean;
  /** Leave staged changes in the working tree (`--keep-index`). */
  keepIndex: boolean;
};

export type CreateStashResult = {
  /** False when there was nothing to stash ("No local changes to save"). */
  created: boolean;
  output: string;
};

// Typed message contract between the webview and the extension host.

export type WebviewToExtensionMessage =
  | { type: "ready" }
  | { type: "refreshStashes" }
  | { type: "selectStash"; ref: string }
  | { type: "applyStash"; ref: string }
  | { type: "popStash"; ref: string }
  | { type: "createStash" }
  | { type: "dropStash"; ref: string }
  | { type: "clearStashes" };

export type ExtensionToWebviewMessage =
  | { type: "stashesLoading" }
  | { type: "stashesLoaded"; payload: GitStashEntry[] }
  | { type: "stashDetailsLoading"; ref: string }
  | { type: "stashDetailsLoaded"; payload: GitStashDetails }
  | { type: "stashActionRunning"; ref: string; action: StashActionKind }
  | { type: "stashActionResult"; result: StashActionResult }
  // Sent after create/drop/clear: stash indices shift, so any current
  // selection is no longer reliable and the webview should reset it.
  | { type: "selectionInvalidated" }
  | { type: "error"; message: string };
