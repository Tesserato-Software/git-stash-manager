# Git Stash Manager for VS Code

A visual Git stash inspector for VS Code that helps you find, inspect, and
understand stashes — including ones created indirectly during commit, merge,
pull, or rebase flows — without leaving the editor.

Inspection is fully read-only. Every mutating action — applying, creating, or
deleting a stash — is opt-in and gated behind an explicit confirmation.

## Features

- Open from the Command Palette: **Git Stash Manager: Open**.
- List all stashes in the current workspace (`git stash list`).
- Show stash metadata: reference, branch, and message.
- Inspect a stash's changed files (`git stash show <ref> --stat`).
- Preview the full diff (`git stash show <ref> --patch`) in two intuitive,
  GitHub-review-inspired modes: a **Split** (side-by-side) view with old on the
  left and new on the right, and a **Unified** view with both line-number
  gutters. Files are collapsible, with large files guarded so the webview never
  freezes.
- **Apply** a stash to your working tree (`git stash apply`, keeps the stash) or
  **Pop** it (`git stash pop`, removes it once it applies cleanly). Both require
  a confirmation dialog first. Merge conflicts are surfaced clearly — the changes
  are applied with conflict markers and the stash is kept for `pop`.
- **Create** a stash (`git stash push`) with an optional message and options to
  include untracked files and to keep staged changes.
- **Drop** a single stash or **Clear all** stashes (`git stash drop` /
  `git stash clear`), each behind a strong confirmation dialog.
- Refresh, filter, and clear loading/empty/error states.

## Screenshots

<!--
  Screenshots to be added before publishing. Drop the PNG files into images/
  using these exact names so the relative links below resolve both on GitHub
  and on the Marketplace listing (which rewrites relative image paths to this
  repository via the "repository" field in package.json — the images must be
  committed on the default branch at publish time).
-->

![The stash list, showing each stash's reference, branch, and message](images/stash-list.png)

![Side-by-side (split) diff of a stash's changed files](images/diff-split.png)

![Creating a new stash, with an optional message and include-untracked / keep-index options](images/create-stash.png)

## Architecture

The extension keeps Git logic and UI strictly separated:

- **Extension host** (`src/extension`) — owns the VS Code APIs, runs Git via
  `execFile` (no shell), parses the output, and exchanges typed messages with
  the webview. Git is never run from the webview.
- **React webview** (`src/webview`) — renders the stash list, details, and diff,
  and sends user actions back to the host.

Shared message and data types live in `src/extension/types/stash.ts`.

```
src/
├─ extension/
│  ├─ extension.ts            # activate / command registration
│  ├─ git/
│  │  ├─ gitService.ts        # execFile-based Git runner + commands
│  │  ├─ stashParser.ts       # pure parsers for list / --stat
│  │  └─ diffParser.ts        # unified patch -> structured diff (shared w/ webview)
│  ├─ webview/
│  │  ├─ StashManagerPanel.ts # webview lifecycle + message handling
│  │  └─ getWebviewHtml.ts    # CSP-scoped HTML shell
│  └─ types/stash.ts          # shared types + message contract
└─ webview/
   ├─ main.tsx, App.tsx
   ├─ components/             # StashList, StashDetails, ChangedFilesList, DiffViewer
   └─ styles/app.css          # styled with VS Code theme variables
```

## Development

```bash
npm install        # install dependencies
npm run build      # build the extension host (tsc) and webview (Vite)
npm run typecheck  # type-check both projects without emitting
npm test           # run parser unit tests (node:test)
```

Then press <kbd>F5</kbd> in VS Code to launch an Extension Development Host and
run **Git Stash Manager: Open** from the Command Palette.

Watch mode during development:

```bash
npm run watch:extension   # in one terminal
npm run watch:webview     # in another
```

## Safety

Every action that touches Git state is opt-in: nothing runs until you confirm a
modal dialog. Apply is non-destructive by nature (it keeps the stash); Pop only
removes the stash when it applies cleanly, and keeps it whenever a conflict
occurs. The destructive actions — **Drop** (one stash) and **Clear all** (every
stash) — are permanent and require confirming a strong dialog before Git runs.
See `planning.md` and `ai-spec-kit.md` for the full spec.
