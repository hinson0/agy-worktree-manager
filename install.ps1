$ErrorActionPreference = "Stop"

$RepoUrl = if ($env:AGY_WORKTREE_MANAGER_REPO) { $env:AGY_WORKTREE_MANAGER_REPO } else { "https://github.com/hinson0/agy-worktree-manager.git" }
$PluginsRoot = Join-Path $HOME ".gemini\config\plugins"
$PluginDir = Join-Path $PluginsRoot "agy-worktree-manager"

New-Item -ItemType Directory -Force -Path $PluginsRoot | Out-Null

if (Test-Path (Join-Path $PluginDir ".git")) {
    Write-Host "Updating agy-worktree-manager in $PluginDir ..."
    git -C $PluginDir pull --ff-only
} elseif (Test-Path $PluginDir) {
    $BackupDir = "$PluginDir.bak"
    Write-Host "Directory $PluginDir already exists. Backing up to $BackupDir ..."
    if (Test-Path $BackupDir) { Remove-Item -Recurse -Force $BackupDir }
    Move-Item $PluginDir $BackupDir
    git clone --depth 1 $RepoUrl $PluginDir
} else {
    Write-Host "Installing agy-worktree-manager into $PluginDir ..."
    git clone --depth 1 $RepoUrl $PluginDir
}

Write-Host ""
Write-Host "Done! Next steps in Antigravity:"
Write-Host "  1. Open Customizations -> Plugins -> Worktree 清理器 (agy-worktree-manager)"
Write-Host "     (restart Antigravity if it does not appear immediately)."
Write-Host "  2. Enable the plugin and open the 'Worktree 清理器' side pane."
