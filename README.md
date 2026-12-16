# Worktree 清理器 (`agy-worktree-manager`)

[中文说明](#中文说明) | [English](#english)

![Worktree 清理前后对比](./assets/before-after.svg)

---

## 中文说明

一款原生、零外部依赖的 **Antigravity 官方 UI Sidecar 侧边栏插件**，专门解决 Antigravity 使用 Git Worktree 时越积越多的「历史 Worktree」幽灵项、孤儿目录与残留分支问题。

### 为什么会有“删不掉的历史 Worktree”？

在 Antigravity 里，单纯操作任意一侧都会留下尾巴：
1. **在 UI 点「归档」**：只隐藏下拉菜单下半段，不会删磁盘上的 Git worktree 目录和本地分支；而且主对话派生的 Subagent 子会话往往不会级联归档，导致幽灵条目继续显示。
2. **在 UI 点「删除对话」**：对话记录删成 `0` 条后，`~/.gemini/config/projects/<id>.json` 里的 `environments` 条目和磁盘 worktree 并不会被移除，反而失去“已归档”隐藏条件变成永久钉子户。
3. **在终端手动 `git worktree remove`**：磁盘清了，但未归档的主/子会话和 `projects/<id>.json` 里的失效 environment 仍留在菜单里。

### 核心功能

- **全景状态面板**：按仓库聚合展示所有 Worktree，一眼识别：
  - `当前会话`（自动锁定保护，禁止误删）
  - `活跃中`（存在未归档主对话）
  - `已归档`（主对话已归档，同步提示漏归档 Subagent 数量）
  - `孤儿目录`（会话已删空但磁盘与分支仍在）
  - `幽灵残留`（磁盘目录已删，但会话或项目配置仍残留）
- **Git 防丢代码保护**：实时检测每个 Worktree 的**未提交改动数**与**未合入/未推送提交数**；存在改动时默认拦截，需在二次确认框中显式勾选「强制删除」才放行，且永不删除 `main` / `master` / `dev` / `test` / `develop` / `release` 保护分支。
- **一键「永久删除」**（联动四步）：
  1. 调用 Antigravity 官方 `ConversationService/DeleteConversation` 永久删除关联主/子会话；
  2. 执行 `git worktree remove` 删除磁盘目录并 `git worktree prune`；
  3. 可选删除对应的非保护本地 Git 分支；
  4. 原子移除 `~/.gemini/config/projects/*.json` 中对应的失效 environment（界面热生效）。
- **「归档并删目录」**：保留聊天历史（将主/子会话统一标为 `archived: true`），同时清掉磁盘目录、分支与项目 environment。
- **「一键清理安全项」**：跳过当前会话、活跃对话和任何脏/未合入目录，安全批量收口。
- **全平台零依赖**：直接复用 Antigravity 内置 `sidecar_sdk` 与 Node 内置 `node:sqlite`，支持 macOS / Windows / Linux，无需 `npm install` 或 Python。

### 安装方法

#### macOS / Linux 一键安装（或更新）

```bash
curl -fsSL https://raw.githubusercontent.com/hinson0/agy-worktree-manager/main/install.sh | bash
```

或手动 clone：

```bash
git clone --depth 1 https://github.com/hinson0/agy-worktree-manager.git ~/.gemini/config/plugins/agy-worktree-manager
```

#### Windows (PowerShell) 一键安装（或更新）

```powershell
irm https://raw.githubusercontent.com/hinson0/agy-worktree-manager/main/install.ps1 | iex
```

或手动 clone：

```powershell
git clone --depth 1 https://github.com/hinson0/agy-worktree-manager.git "$HOME\.gemini\config\plugins\agy-worktree-manager"
```

#### 启用插件

1. 打开 Antigravity -> **Customizations / Plugins** -> 找到 **Worktree 清理器 (`agy-worktree-manager`)**（如未立即出现，刷新界面或重启一次 Antigravity）。
2. 开启插件开关，在右侧边栏打开 **Worktree 清理器** 面板即可使用。

### 隐私与运行范围披露

- **纯本地运行**：无任何外部网络请求、无遥测、不接触任何账号凭据或 OAuth Token。
- **读取/写入范围**：
  - 只读扫描 `~/.gemini/antigravity/worktrees/`、`~/.gemini/antigravity/conversation_summaries.db`、`~/.gemini/antigravity/annotations/`；
  - 仅在用户点击确认删除/归档时，调用本机 Antigravity `ConversationService`（`127.0.0.1`）、执行 `git worktree remove` / `git branch -D`，以及原子清理 `~/.gemini/config/projects/*.json` 中对应的纯 worktree environment 条目。
- **完全卸载**：在 Antigravity 插件页关闭/卸载，或直接删除 `~/.gemini/config/plugins/agy-worktree-manager` 目录即可。

---

## English

A native, zero-dependency **Antigravity UI Sidecar plugin** for visually inspecting and cleanly removing Git worktrees across all repositories — eliminating ghost "History Worktree" entries, orphaned worktree folders, leaked subagents, and stale local branches in one click.

### Features

- **Unified Status View**: Categorizes every worktree as `Current` (locked), `Active`, `Archived`, `Orphan`, or `Ghost`, with conversation titles, branch names, dirty file counts, and unmerged commit counts.
- **Safety Guards**: Blocks deletion of the active conversation/worktree, refuses dirty or unmerged worktrees unless explicitly force-confirmed, and never deletes protected branches (`main`, `master`, `dev`, `test`, `develop`, `release`).
- **One-Click Permanent Delete**: Removes associated main/subagent conversations via Antigravity's official `ConversationService/DeleteConversation`, runs `git worktree remove` + `git worktree prune`, optionally deletes the local branch, and atomically prunes stale `environments` from `~/.gemini/config/projects/*.json`.
- **Archive & Remove Directory**: Keeps conversation history (`archived: true` for both parent and subagents) while removing disk directories, branches, and stale environment entries.
- **Cross-Platform & Zero Dependencies**: Uses Antigravity's built-in `sidecar_sdk` and Node's built-in `node:sqlite` (works on macOS, Windows, and Linux without `npm install` or Python).

### Install

```bash
# macOS / Linux
git clone --depth 1 https://github.com/hinson0/agy-worktree-manager.git ~/.gemini/config/plugins/agy-worktree-manager
```

```powershell
# Windows (PowerShell)
git clone --depth 1 https://github.com/hinson0/agy-worktree-manager.git "$HOME\.gemini\config\plugins\agy-worktree-manager"
```

Then enable **Worktree 清理器 (`agy-worktree-manager`)** in Antigravity's **Customizations / Plugins** page and open its side pane.

## License

[MIT](./LICENSE)
