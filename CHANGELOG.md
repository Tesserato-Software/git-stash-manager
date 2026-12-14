# Changelog

All notable changes to the **Git Stash Manager** extension are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.0] - 2026-12-14

### Added

- **Create stash** (`git stash push`) from the panel toolbar, with an optional
  message and options to include untracked files (`--include-untracked`) and to
  keep staged changes in the working tree (`--keep-index`).
- **Drop** a single stash (`git stash drop`) from the stash details pane, and
  **Clear all** stashes (`git stash clear`) from the toolbar. Both are
  destructive and require confirming a strong modal dialog ("Delete" /
  "Delete all") before Git runs.
- Continuous integration (GitHub Actions) running type-check, tests, build, and
  `vsce package` on every pull request and on pushes to `main`.

### Changed

- After creating, dropping, or clearing stashes, the current selection is reset,
  since those operations shift stash indices.

## [0.2.0] - 2026-07-23

### Added

- **Apply** a stash to the working tree (`git stash apply`, keeps the stash) and
  **Pop** it (`git stash pop`, removes it once it applies cleanly), from the
  stash details pane.
- Both actions require confirming a modal dialog before Git runs.
- Merge conflicts are reported as a distinct, non-fatal outcome: the changes are
  applied with conflict markers, the stash is kept for `pop`, and the user is
  notified. Genuine blockers (e.g. changes that would be overwritten) still
  surface as errors.
- The stash list refreshes automatically after an apply or pop.
- An extension icon for the Marketplace listing.

### Fixed

- Opening the manager in a multi-root workspace no longer shows a red error
  banner (and no longer repeats it on every action). The extension now informs
  the user once, via a non-intrusive notification, that it operates on the first
  workspace folder.

## [0.1.0] - 2026-07-06

### Added

- Initial release.
- Command **Git Stash Manager: Open** to launch the stash inspector.
- List all stashes in the current workspace with reference, branch, and message.
- Inspect a stash's changed files (`git stash show <ref> --stat`).
- Preview the full diff in **Split** (side-by-side) and **Unified** views, with
  collapsible files and large-file guards.
- Refresh, filter, and loading/empty/error states.

Read-only and safe: this version never applies, pops, drops, or otherwise
mutates Git state.
