import * as vscode from "vscode";
import {
  GitError,
  applyStash,
  clearStashes,
  createStash,
  dropStash,
  getStashDetails,
  isGitRepository,
  listStashes,
  popStash
} from "../git/gitService";
import type {
  ExtensionToWebviewMessage,
  StashActionKind,
  WebviewToExtensionMessage
} from "../types/stash";
import { getWebviewHtml } from "./getWebviewHtml";

/**
 * Owns the single Git Stash Manager webview panel. Runs Git on the extension
 * host, parses output, and exchanges typed messages with the React UI.
 */
export class StashManagerPanel {
  static readonly viewType = "gitStashManager.panel";
  private static current: StashManagerPanel | undefined;

  private readonly disposables: vscode.Disposable[] = [];
  /** Guards the one-time multi-root notice so it isn't repeated on every action. */
  private multiRootNoticeShown = false;

  static show(extensionUri: vscode.Uri): void {
    const column = vscode.window.activeTextEditor?.viewColumn;

    if (StashManagerPanel.current) {
      StashManagerPanel.current.panel.reveal(column);
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      StashManagerPanel.viewType,
      "Git Stash Manager",
      column ?? vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, "dist", "webview")]
      }
    );

    StashManagerPanel.current = new StashManagerPanel(panel, extensionUri);
  }

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri
  ) {
    this.panel.webview.html = getWebviewHtml(this.panel.webview, extensionUri);

    this.panel.webview.onDidReceiveMessage(
      (message: WebviewToExtensionMessage) => this.handleMessage(message),
      undefined,
      this.disposables
    );

    this.panel.onDidDispose(() => this.dispose(), undefined, this.disposables);
  }

  private post(message: ExtensionToWebviewMessage): void {
    void this.panel.webview.postMessage(message);
  }

  private async handleMessage(message: WebviewToExtensionMessage): Promise<void> {
    switch (message.type) {
      case "ready":
      case "refreshStashes":
        await this.refreshStashes();
        break;
      case "selectStash":
        await this.loadStashDetails(message.ref);
        break;
      case "applyStash":
        await this.runStashAction(message.ref, "apply");
        break;
      case "popStash":
        await this.runStashAction(message.ref, "pop");
        break;
      case "createStash":
        await this.createStash();
        break;
      case "dropStash":
        await this.dropStashAction(message.ref);
        break;
      case "clearStashes":
        await this.clearStashesAction();
        break;
    }
  }

  /** Resolve the workspace folder Git should run in, or report why it can't. */
  private resolveCwd(): string | undefined {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders || folders.length === 0) {
      this.post({
        type: "error",
        message: "No workspace folder is open. Open a Git repository to inspect its stashes."
      });
      return undefined;
    }
    if (folders.length > 1) {
      // Operate on the first folder. This is a limitation, not an error, so it
      // must not raise the webview error banner (which would also reappear on
      // every refresh/select/action). Inform the user once, non-intrusively.
      if (!this.multiRootNoticeShown) {
        this.multiRootNoticeShown = true;
        void vscode.window.showInformationMessage(
          `Git Stash Manager is using the "${folders[0].name}" workspace folder.`
        );
      }
    }
    return folders[0].uri.fsPath;
  }

  private async refreshStashes(): Promise<void> {
    const cwd = this.resolveCwd();
    if (!cwd) {
      return;
    }

    this.post({ type: "stashesLoading" });
    try {
      if (!(await isGitRepository(cwd))) {
        this.post({
          type: "error",
          message: "The current workspace folder is not a Git repository."
        });
        return;
      }
      const stashes = await listStashes(cwd);
      this.post({ type: "stashesLoaded", payload: stashes });
    } catch (error) {
      this.reportError(error);
    }
  }

  private async loadStashDetails(ref: string): Promise<void> {
    const cwd = this.resolveCwd();
    if (!cwd) {
      return;
    }

    this.post({ type: "stashDetailsLoading", ref });
    try {
      const details = await getStashDetails(ref, cwd);
      this.post({ type: "stashDetailsLoaded", payload: details });
    } catch (error) {
      this.reportError(error);
    }
  }

  /**
   * Apply (or pop) a stash after an explicit, modal confirmation. This is the
   * first mutating action the extension performs, so the guardrail matters: the
   * user must confirm, and conflicts are surfaced without being treated as
   * failures.
   */
  private async runStashAction(ref: string, action: StashActionKind): Promise<void> {
    const cwd = this.resolveCwd();
    if (!cwd) {
      return;
    }

    const verb = action === "pop" ? "Pop" : "Apply";
    const detail =
      action === "pop"
        ? `This applies the changes from ${ref} onto your working tree and removes the stash once it applies cleanly.`
        : `This merges the changes from ${ref} into your working tree. The stash is kept.`;
    const confirmed = await vscode.window.showWarningMessage(
      `${verb} ${ref}?`,
      { modal: true, detail },
      verb
    );
    if (confirmed !== verb) {
      return; // User dismissed the dialog: do nothing.
    }

    this.post({ type: "stashActionRunning", ref, action });
    try {
      const result = action === "pop" ? await popStash(ref, cwd) : await applyStash(ref, cwd);
      this.post({ type: "stashActionResult", result });

      if (result.outcome === "conflict") {
        void vscode.window.showWarningMessage(
          `${verb} of ${ref} produced merge conflicts. Resolve them in your working tree.` +
            (action === "pop" ? " The stash was kept." : "")
        );
      } else {
        void vscode.window.showInformationMessage(
          action === "pop" ? `Popped ${ref}.` : `Applied ${ref}.`
        );
      }

      // The working tree changed, and a successful pop removes the stash, so the
      // list is now stale — reload it.
      await this.refreshStashes();
    } catch (error) {
      // The webview clears its busy state when it receives the error message.
      this.reportError(error);
    }
  }

  /** Create a new stash, collecting the message and options via native prompts. */
  private async createStash(): Promise<void> {
    const cwd = this.resolveCwd();
    if (!cwd) {
      return;
    }

    const message = await vscode.window.showInputBox({
      title: "Create stash",
      prompt: "Optional message for the new stash",
      placeHolder: "e.g. WIP on login form"
    });
    if (message === undefined) {
      return; // User cancelled the input box.
    }

    const options = await vscode.window.showQuickPick(
      [
        { label: "Include untracked files", flag: "untracked" as const },
        { label: "Keep staged changes in the working tree", flag: "keepIndex" as const }
      ],
      {
        canPickMany: true,
        title: "Create stash — options",
        placeHolder: "Select options (optional), then press Enter"
      }
    );
    if (options === undefined) {
      return; // User cancelled the options picker.
    }

    this.post({ type: "stashesLoading" });
    try {
      const result = await createStash(cwd, {
        message,
        includeUntracked: options.some((o) => o.flag === "untracked"),
        keepIndex: options.some((o) => o.flag === "keepIndex")
      });
      void vscode.window.showInformationMessage(
        result.created ? "Created a new stash." : "No local changes to stash."
      );
      this.post({ type: "selectionInvalidated" });
      await this.refreshStashes();
    } catch (error) {
      this.reportError(error);
    }
  }

  /** Permanently delete a single stash after a strong, modal confirmation. */
  private async dropStashAction(ref: string): Promise<void> {
    const cwd = this.resolveCwd();
    if (!cwd) {
      return;
    }

    const confirmed = await vscode.window.showWarningMessage(
      `Delete ${ref}?`,
      {
        modal: true,
        detail: `This permanently deletes the stash ${ref}. This cannot be undone.`
      },
      "Delete"
    );
    if (confirmed !== "Delete") {
      return;
    }

    this.post({ type: "stashesLoading" });
    try {
      await dropStash(ref, cwd);
      void vscode.window.showInformationMessage(`Deleted ${ref}.`);
      this.post({ type: "selectionInvalidated" });
      await this.refreshStashes();
    } catch (error) {
      this.reportError(error);
    }
  }

  /** Permanently delete every stash after a strong, modal confirmation. */
  private async clearStashesAction(): Promise<void> {
    const cwd = this.resolveCwd();
    if (!cwd) {
      return;
    }

    let count: number;
    try {
      count = (await listStashes(cwd)).length;
    } catch (error) {
      this.reportError(error);
      return;
    }
    if (count === 0) {
      void vscode.window.showInformationMessage("There are no stashes to clear.");
      return;
    }

    const confirmed = await vscode.window.showWarningMessage(
      `Delete all ${count} ${count === 1 ? "stash" : "stashes"}?`,
      {
        modal: true,
        detail: "This permanently deletes every stash in this repository. This cannot be undone."
      },
      "Delete all"
    );
    if (confirmed !== "Delete all") {
      return;
    }

    this.post({ type: "stashesLoading" });
    try {
      await clearStashes(cwd);
      void vscode.window.showInformationMessage(
        `Cleared ${count} ${count === 1 ? "stash" : "stashes"}.`
      );
      this.post({ type: "selectionInvalidated" });
      await this.refreshStashes();
    } catch (error) {
      this.reportError(error);
    }
  }

  private reportError(error: unknown): void {
    if (error instanceof GitError) {
      if (error.details) {
        console.error(`[Git Stash Manager] ${error.message}\n${error.details}`);
      }
      this.post({ type: "error", message: error.message });
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error("[Git Stash Manager] Unexpected error", error);
    this.post({ type: "error", message: `Unexpected error: ${message}` });
  }

  private dispose(): void {
    StashManagerPanel.current = undefined;
    this.panel.dispose();
    while (this.disposables.length) {
      this.disposables.pop()?.dispose();
    }
  }
}
