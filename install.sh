#!/usr/bin/env bash
set -euo pipefail

REPO_URL="${AGY_WORKTREE_MANAGER_REPO:-https://github.com/hinson0/agy-worktree-manager.git}"
PLUGIN_DIR="${HOME}/.gemini/config/plugins/agy-worktree-manager"

mkdir -p "$(dirname "$PLUGIN_DIR")"

if [ -d "$PLUGIN_DIR/.git" ]; then
  echo "Updating agy-worktree-manager in $PLUGIN_DIR ..."
  git -C "$PLUGIN_DIR" pull --ff-only
elif [ -d "$PLUGIN_DIR" ]; then
  echo "Directory $PLUGIN_DIR already exists (not a git clone). Backing up to ${PLUGIN_DIR}.bak ..."
  rm -rf "${PLUGIN_DIR}.bak"
  mv "$PLUGIN_DIR" "${PLUGIN_DIR}.bak"
  git clone --depth 1 "$REPO_URL" "$PLUGIN_DIR"
else
  echo "Installing agy-worktree-manager into $PLUGIN_DIR ..."
  git clone --depth 1 "$REPO_URL" "$PLUGIN_DIR"
fi

echo ""
echo "Done! Next steps in Antigravity:"
echo "  1. Open Customizations -> Plugins -> Worktree 清理器 (agy-worktree-manager)"
echo "     (restart Antigravity if it does not appear immediately)."
echo "  2. Enable the plugin and open the 'Worktree 清理器' side pane."
