# Worktree 清理器 (`agy-worktree-manager`)

**简体中文** | [English](./README_EN.md)

一款原生、零外部依赖的 **Antigravity 官方 UI Sidecar 侧边栏插件**，专门解决 Antigravity 使用 Git Worktree 时，新建对话「分支 / 历史 Worktree」列表越积越多的幽灵残留、孤儿目录与废弃分支问题。

![Antigravity Worktree 清理前后对比](./assets/before-after.svg)

## 为什么会有“删不掉的历史 Worktree”？

在 Antigravity 中，只清单一侧都会留尾巴：

1. **在 UI 点「归档」**：仅隐藏对话本身，不会删磁盘上的 Git worktree 目录和本地分支；而且主对话派生的 Subagent 子会话不会级联归档，新建对话时仍会残留分支与历史 Worktree。
2. **在 UI 点「删除对话」**：对话记录被删成 `0` 条后，`~/.gemini/config/projects/<id>.json` 中的 `environments` 条目与磁盘 worktree 并不会被移除，反而失去“已归档”隐藏条件，变成永久钉子户。
3. **在终端手动 `git worktree remove`**：磁盘清了，但未归档的主/子会话和 `projects/<id>.json` 中的失效 environment 仍挂在新建对话的历史 Worktree 列表里。

## 核心功能

- **默认聚焦当前仓库，全景分类清晰**：打开面板自动定位到当前对话所在仓库（也可一键切换「全部仓库」），一眼区分 5 种状态并在卡片内直接给出原因提示：
  - `当前会话`：自动锁定保护，防止误删正在使用的工作区
  - `活跃中`：主对话未归档，批量清理自动跳过
  - `已归档 · 有残留`：已手动归档但磁盘与分支仍留着，新建会话仍会显示
  - `孤儿目录`：对话已删空（0 条），但磁盘目录、分支与项目配置未清
  - `幽灵残留`：磁盘目录已删，但残留配置或漏归档子会话仍在菜单中显示
- **两种清理模式，按需选择**：
  - **「归档并删目录」/「删目录留记录」（日常推荐）**：保留聊天记录（主/子会话统一标为已归档，仍可在「已归档对话」/ 搜索中只读回看），同时删除磁盘目录、本地分支并清理项目配置，新建对话列表不再残留。
  - **「永久删除」（测试 / 废话会话）**：通过官方 `ConversationService/DeleteConversation` 永久抹掉主/子会话（不可恢复），并联动删目录、删分支、清项目配置，零痕迹。
- **一键清理安全项**：仅处理“已归档/孤儿且 Git 干净”及“幽灵残留”，自动跳过当前会话、活跃对话和任何脏/未合入目录。
- **Git 防丢代码保护**：实时检测未提交改动与未合入/未推送提交，有风险时默认拦截（需在二次确认框中手动勾选「强制删除」才放行）；`main` / `master` / `dev` / `test` / `develop` / `release` 保护分支永不删除。
- **跨平台零依赖**：直接复用 Antigravity 内置 `sidecar_sdk` 与 Node 内置 `node:sqlite`，支持 macOS / Windows / Linux，无需 `npm install` 或 Python。

## 安装方法

### macOS / Linux 一键安装（或更新）

```bash
curl -fsSL https://raw.githubusercontent.com/hinson0/agy-worktree-manager/main/install.sh | bash
```

或手动 clone：

```bash
git clone --depth 1 https://github.com/hinson0/agy-worktree-manager.git ~/.gemini/config/plugins/agy-worktree-manager
```

### Windows (PowerShell) 一键安装（或更新）

```powershell
irm https://raw.githubusercontent.com/hinson0/agy-worktree-manager/main/install.ps1 | iex
```

或手动 clone：

```powershell
git clone --depth 1 https://github.com/hinson0/agy-worktree-manager.git "$HOME\.gemini\config\plugins\agy-worktree-manager"
```

### 启用插件

1. 打开 Antigravity → **Customizations / Plugins** → 找到 **Worktree 清理器 (`agy-worktree-manager`)**（如未立即出现，刷新界面或重启一次 Antigravity）。
2. 开启插件开关，在右侧边栏打开 **Worktree 清理器** 面板即可使用（右上角内置「说明」与对比图）。

## 隐私与运行范围说明

- **纯本地运行**：无任何外部网络请求、无遥测、不读取任何账号凭据或 OAuth Token。
- **本地读写范围**：
  - 只读扫描 `~/.gemini/antigravity/worktrees/`、`~/.gemini/antigravity/conversation_summaries.db`、`~/.gemini/antigravity/annotations/`；
  - 仅在用户二次确认执行清理时，调用本机 Antigravity `ConversationService`（`127.0.0.1`）、执行 `git worktree remove` / `git branch -D`，以及原子清理 `~/.gemini/config/projects/*.json` 中对应的纯 worktree environment 条目。
- **完全卸载**：在 Antigravity 插件页关闭或卸载，或直接删除 `~/.gemini/config/plugins/agy-worktree-manager` 目录即可。

## 开源协议

[MIT](./LICENSE)
