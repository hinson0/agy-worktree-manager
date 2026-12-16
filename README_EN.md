# Worktree Manager (`agy-worktree-manager`)

[简体中文](./README.md) | **English**

A native, zero-dependency **Antigravity UI Sidecar plugin** for visually inspecting and cleanly removing Git worktrees across all repositories — eliminating ghost "History Worktree" entries, orphaned worktree folders, leaked subagents, and stale local branches from Antigravity's new-conversation picker.

![Before and After Worktree Cleanup](./assets/before-after-en.svg)

## Why do stale "History Worktree" entries keep piling up?

Cleaning only one side in Antigravity always leaves leftovers behind:

1. **Archiving a conversation in UI**: Hides the conversation, but does not delete the worktree directory or local Git branch — and subagent child conversations are not cascade-archived, keeping ghost entries alive.
2. **Deleting a conversation in UI**: Drops the conversation count to `0`, yet leaves the disk worktree and the `environments` entry in `~/.gemini/config/projects/<id>.json` intact, turning it into a permanent ghost entry that cannot even be hidden by archiving.
3. **Running `git worktree remove` manually**: Cleans disk files, but unarchived parent/subagent conversations and stale `projects/<id>.json` environments remain visible in the new-conversation worktree picker.

## Features

- **Active-Repo Default & Clear Status Hints**: Automatically focuses on the current repository on open (with an "All Repositories" switcher) and labels every worktree with inline explanations:
  - `Current`: Locked and protected while you are working in it
  - `Active`: Unarchived parent conversation, automatically skipped by batch cleanup
  - `Archived · Residual`: Conversation archived, but disk folder & local branch still show up in the picker
  - `Orphan`: Conversation deleted (`0` records), but folder, branch, and project environment remain
  - `Ghost`: Disk directory removed, yet stale project environments or unarchived subagents remain
- **Two Cleanup Modes**:
  - **Archive & Remove Directory / Remove Dir, Keep History** *(recommended for daily work)*: Keeps conversation transcripts readable under Archived/Search while removing the disk worktree, local branch, and project environment entry.
  - **Permanent Delete** *(for scratch/test sessions)*: Permanently deletes parent & subagent conversations via Antigravity's official `ConversationService/DeleteConversation`, removes the worktree directory and local branch, and prunes the project environment entry.
- **One-Click Safe Batch Cleanup**: Cleans only clean archived/orphan worktrees and ghost entries, never touching active conversations or dirty/unmerged workspaces.
- **Git Data-Loss Guards**: Detects uncommitted changes and unmerged/unpushed commits in real time; blocks removal unless explicitly force-confirmed, and never deletes protected branches (`main`, `master`, `dev`, `test`, `develop`, `release`).
- **Cross-Platform & Zero Dependencies**: Built directly on Antigravity's `sidecar_sdk` and Node's built-in `node:sqlite`. Works on macOS, Windows, and Linux without `npm install` or Python.

## Installation

### Option 1: Official `agy` CLI (Recommended, macOS / Windows / Linux)

```bash
agy plugin install https://github.com/hinson0/agy-worktree-manager
```

### Option 2: Install Script / Manual Clone (if `agy` CLI is not installed)

**macOS / Linux:**

```bash
curl -fsSL https://raw.githubusercontent.com/hinson0/agy-worktree-manager/main/install.sh | bash
```

**Windows (PowerShell):**

```powershell
irm https://raw.githubusercontent.com/hinson0/agy-worktree-manager/main/install.ps1 | iex
```

Or manually clone into `~/.gemini/config/plugins/agy-worktree-manager` (on Windows: `%USERPROFILE%\.gemini\config\plugins\agy-worktree-manager`).

### Enable in Antigravity

1. Open **Customizations / Plugins** → **Worktree 清理器 (`agy-worktree-manager`)** (refresh UI or restart Antigravity once if newly installed).
2. Enable the plugin and open the **Worktree 清理器** side pane.

## Privacy & Runtime Scope

- **100% Local**: No external network calls, no telemetry, and no access to OAuth tokens or system keychains.
- **Local Scope**:
  - Read-only inspection of `~/.gemini/antigravity/worktrees/`, `~/.gemini/antigravity/conversation_summaries.db`, and `~/.gemini/antigravity/annotations/`.
  - Only upon explicit user confirmation: calls local Antigravity `ConversationService` (`127.0.0.1`), runs `git worktree remove` / `git branch -D`, and atomically prunes matching worktree entries from `~/.gemini/config/projects/*.json`.
- **Uninstall**: Disable/uninstall from the Antigravity Plugins page or delete `~/.gemini/config/plugins/agy-worktree-manager`.

## License

[MIT](./LICENSE)
