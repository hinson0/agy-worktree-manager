/**
 * Antigravity Worktree Manager Sidecar Backend.
 *
 * Cross-platform (macOS / Windows / Linux), zero external dependencies:
 * uses Antigravity's built-in `sidecar_sdk` and Node's built-in `node:sqlite`.
 *
 * Provides a local Web UI (AUX_PANE) for inspecting all Git worktrees under
 * ~/.gemini/antigravity/worktrees/ and performing one-click permanent deletion
 * or archive+cleanup across:
 *   1) Antigravity conversations & subagents (ConversationService API)
 *   2) Git worktree directory + local branch + worktree prune
 *   3) ~/.gemini/config/projects/*.json dead environment entries
 */

import { execFile } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Response, SidecarApp } from 'sidecar_sdk';

const execFileAsync = promisify(execFile);
const __dirname = dirname(fileURLToPath(import.meta.url));

const HOME = homedir();
const AGY_DIR = process.env.ANTIGRAVITY_APP_DATA_DIR || join(HOME, '.gemini', 'antigravity');
const CONFIG_DIR = join(HOME, '.gemini', 'config');
const PROJECTS_DIR = join(CONFIG_DIR, 'projects');
const WORKTREES_ROOT = resolve(join(AGY_DIR, 'worktrees'));
const DB_PATH = join(AGY_DIR, 'conversation_summaries.db');
const ANNOTATIONS_DIR = join(AGY_DIR, 'annotations');

const PROTECTED_BRANCHES = new Set(['main', 'master', 'dev', 'test', 'develop', 'release']);
const SAFE_SEGMENT_RE = /^[A-Za-z0-9._-]+$/;
const ARCHIVED_RE = /\barchived\s*:\s*true\b/;
const TITLE_RE = /title\s*:\s*"((?:\\.|[^"\\])*)"/;

const STATIC_ASSETS = {
  '/styles.css': [join(__dirname, 'styles.css'), 'text/css; charset=utf-8'],
  '/app.js': [join(__dirname, 'app.js'), 'application/javascript; charset=utf-8'],
  '/before-after.svg': [
    join(__dirname, '..', '..', 'assets', 'before-after.svg'),
    'image/svg+xml; charset=utf-8',
  ],
};

function isSafeSegment(seg) {
  return (
    typeof seg === 'string' &&
    seg.length > 0 &&
    seg.length <= 200 &&
    seg !== '.' &&
    seg !== '..' &&
    !seg.startsWith('.') &&
    SAFE_SEGMENT_RE.test(seg)
  );
}

function isWithinDir(parentDir, targetPath) {
  const rel = relative(resolve(parentDir), resolve(targetPath));
  return Boolean(rel) && !rel.startsWith('..') && !isAbsolute(rel);
}

function resolveWorktreePath(repo, name) {
  if (!isSafeSegment(repo) || !isSafeSegment(name)) {
    throw new Error('无效的仓库名或 worktree 名称');
  }
  const full = resolve(WORKTREES_ROOT, repo, name);
  if (!isWithinDir(WORKTREES_ROOT, full)) {
    throw new Error('路径越界，已拒绝操作');
  }
  return full;
}

function parseWorktreeUri(uri) {
  if (typeof uri !== 'string' || !uri.startsWith('file://')) return null;
  let localPath;
  try {
    localPath = resolve(fileURLToPath(uri));
  } catch {
    return null;
  }
  const rel = relative(WORKTREES_ROOT, localPath);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
  const parts = rel.split(/[\\/]+/).filter(Boolean);
  if (parts.length < 2) return null;
  const [repo, name] = parts;
  if (!isSafeSegment(repo) || !isSafeSegment(name)) return null;
  return { repo, name, key: `${repo}/${name}`, path: join(WORKTREES_ROOT, repo, name) };
}

async function runGit(args, cwd) {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd,
      encoding: 'utf-8',
      maxBuffer: 2 * 1024 * 1024,
      timeout: 15000,
      windowsHide: true,
    });
    return { ok: true, stdout: stdout || '', stderr: stderr || '' };
  } catch (err) {
    return {
      ok: false,
      stdout: err.stdout || '',
      stderr: err.stderr || err.message || 'git command failed',
    };
  }
}

function resolveMainRepo(wtPath) {
  const gitFile = join(wtPath, '.git');
  if (!existsSync(gitFile)) return null;
  try {
    const stat = statSync(gitFile);
    if (!stat.isFile()) return null;
    const content = readFileSync(gitFile, 'utf-8').trim();
    if (!content.startsWith('gitdir:')) return null;
    let gitdir = content.slice('gitdir:'.length).trim();
    if (!isAbsolute(gitdir)) {
      gitdir = resolve(wtPath, gitdir);
    } else {
      gitdir = resolve(gitdir);
    }
    const parent1 = dirname(gitdir); // .../.git/worktrees
    const parent2 = dirname(parent1); // .../.git
    if (basename(parent1) === 'worktrees' && basename(parent2) === '.git') {
      return dirname(parent2);
    }
  } catch {
    return null;
  }
  return null;
}

function readAnnotation(cid) {
  const annPath = join(ANNOTATIONS_DIR, `${cid}.pbtxt`);
  if (!existsSync(annPath)) return { archived: false, title: '' };
  try {
    const txt = readFileSync(annPath, 'utf-8');
    const archived = ARCHIVED_RE.test(txt);
    let title = '';
    const m = TITLE_RE.exec(txt);
    if (m) {
      try {
        title = JSON.parse(`"${m[1]}"`);
      } catch {
        title = m[1];
      }
    }
    return { archived, title };
  } catch {
    return { archived: false, title: '' };
  }
}

function loadWorktreeConversations() {
  if (!existsSync(DB_PATH)) return [];
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  let rows = [];
  try {
    rows = db
      .prepare(
        `
        SELECT conversation_id, title, workspace_uris, parent_conversation_id,
               last_user_input_time, last_modified_time
        FROM conversation_summaries
        WHERE workspace_uris LIKE '%/worktrees/%'
        ORDER BY last_user_input_time DESC, last_modified_time DESC
        `,
      )
      .all();
  } finally {
    db.close();
  }

  const out = [];
  for (const row of rows) {
    let uris;
    try {
      uris = JSON.parse(row.workspace_uris);
    } catch {
      continue;
    }
    if (!Array.isArray(uris)) continue;
    const keys = new Set();
    for (const u of uris) {
      const parsed = parseWorktreeUri(u);
      if (parsed) keys.add(parsed.key);
    }
    if (keys.size === 0) continue;
    const { archived, title: annTitle } = readAnnotation(row.conversation_id);
    out.push({
      id: row.conversation_id,
      title: annTitle || row.title || '',
      parentId: row.parent_conversation_id || '',
      isSubagent: Boolean(row.parent_conversation_id),
      archived,
      lastUserInputTime: row.last_user_input_time || '',
      lastModifiedTime: row.last_modified_time || '',
      keys: Array.from(keys).sort(),
    });
  }
  return out;
}

function loadProjectEnvironments() {
  const map = new Map();
  if (!existsSync(PROJECTS_DIR)) return map;
  let files = [];
  try {
    files = readdirSync(PROJECTS_DIR).filter((f) => f.endsWith('.json'));
  } catch {
    return map;
  }

  for (const fname of files) {
    const fpath = join(PROJECTS_DIR, fname);
    let data;
    try {
      data = JSON.parse(readFileSync(fpath, 'utf-8'));
    } catch {
      continue;
    }
    const envs = data?.environments?.environments;
    if (!Array.isArray(envs)) continue;
    const projName = data.name || fname.replace(/\.json$/, '');
    for (const env of envs) {
      const resources = env?.resources?.resources;
      if (!Array.isArray(resources)) continue;
      for (const r of resources) {
        const parsed = parseWorktreeUri(r?.folderUri);
        if (!parsed) continue;
        if (!map.has(parsed.key)) {
          map.set(parsed.key, { projectNames: new Set(), files: new Set() });
        }
        const entry = map.get(parsed.key);
        entry.projectNames.add(projName);
        entry.files.add(fpath);
      }
    }
  }
  return map;
}

function pruneProjectEnvironmentsForKeys(targetKeys) {
  if (!targetKeys.size || !existsSync(PROJECTS_DIR)) return { removed: 0, touchedFiles: [] };
  let files = [];
  try {
    files = readdirSync(PROJECTS_DIR).filter((f) => f.endsWith('.json'));
  } catch {
    return { removed: 0, touchedFiles: [] };
  }

  let removed = 0;
  const touchedFiles = [];

  for (const fname of files) {
    const fpath = join(PROJECTS_DIR, fname);
    let data;
    try {
      data = JSON.parse(readFileSync(fpath, 'utf-8'));
    } catch {
      continue;
    }
    const envsContainer = data?.environments;
    const envs = envsContainer?.environments;
    if (!Array.isArray(envs) || envs.length === 0) continue;

    const kept = [];
    let fileRemoved = 0;

    for (const env of envs) {
      const resources = env?.resources?.resources;
      if (!Array.isArray(resources) || resources.length === 0) {
        kept.push(env);
        continue;
      }
      const parsedList = resources.map((r) => parseWorktreeUri(r?.folderUri));
      const allWorktree = parsedList.every(Boolean);
      const allMatched = allWorktree && parsedList.every((p) => targetKeys.has(p.key));
      if (allMatched) {
        fileRemoved += 1;
      } else {
        kept.push(env);
      }
    }

    if (fileRemoved > 0) {
      envsContainer.environments = kept;
      const mode = statSync(fpath).mode;
      const tmp = `${fpath}.tmp`;
      writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
      try {
        chmodSync(tmp, mode);
      } catch {
        // Best-effort on platforms where chmod modes differ (e.g. Windows).
      }
      renameSync(tmp, fpath);
      removed += fileRemoved;
      touchedFiles.push(fname);
    }
  }

  return { removed, touchedFiles };
}

async function callConversationService(method, payload) {
  const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!lsAddr || !csrf) {
    throw new Error('缺少 ANTIGRAVITY_LS_ADDRESS 或 ANTIGRAVITY_CSRF_TOKEN');
  }
  const url = `http://${lsAddr}/product.v1.ConversationService/${method}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
      'x-antigravity-csrf-token': csrf,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    if (method === 'DeleteConversation' && (res.status === 404 || /not[_\s-]?found/i.test(text))) {
      return { alreadyDeleted: true };
    }
    throw new Error(`${method} 失败 (HTTP ${res.status}): ${text.slice(0, 160)}`);
  }
  return res.json().catch(() => ({}));
}

async function inspectDiskWorktree(wtPath) {
  const mainRepo = resolveMainRepo(wtPath);
  if (!mainRepo || !existsSync(mainRepo)) {
    return {
      mainRepo: null,
      branch: '',
      branchProtected: false,
      dirtyCount: 0,
      unmergedCommits: 0,
      gitError: '无法定位主仓库 (.git/worktrees)',
    };
  }

  const [br, st, head] = await Promise.all([
    runGit(['rev-parse', '--abbrev-ref', 'HEAD'], wtPath),
    runGit(['status', '--porcelain'], wtPath),
    runGit(['rev-parse', 'HEAD'], wtPath),
  ]);

  const branch = br.ok ? br.stdout.trim() : '';
  const dirtyCount = st.ok ? st.stdout.split(/\r?\n/).filter((l) => l.trim()).length : 0;
  const gitError = st.ok ? '' : st.stderr.trim() || 'git status 失败';
  let unmergedCommits = 0;

  if (head.ok && head.stdout.trim()) {
    const sha = head.stdout.trim();
    const revArgs = ['rev-list', '--count', sha, '--not', '--remotes'];
    if (branch && branch !== 'HEAD') {
      revArgs.push(`--exclude=refs/heads/${branch}`);
    }
    revArgs.push('--branches');
    const rev = await runGit(revArgs, mainRepo);
    if (rev.ok) {
      const n = Number.parseInt(rev.stdout.trim(), 10);
      if (Number.isFinite(n)) unmergedCommits = n;
    }
  }

  return {
    mainRepo,
    branch,
    branchProtected: PROTECTED_BRANCHES.has(branch),
    dirtyCount,
    unmergedCommits,
    gitError,
  };
}

async function scanAllWorktrees({ activeConversationId = '', activeWorkspaceUris = [] } = {}) {
  const convs = loadWorktreeConversations();
  const envMap = loadProjectEnvironments();

  const activeWorktreeKeys = new Set();
  for (const uri of activeWorkspaceUris) {
    const parsed = parseWorktreeUri(uri);
    if (parsed) activeWorktreeKeys.add(parsed.key);
  }

  const convByKey = new Map();
  for (const c of convs) {
    for (const key of c.keys) {
      if (!convByKey.has(key)) convByKey.set(key, []);
      convByKey.get(key).push(c);
    }
  }

  const diskKeys = new Map();
  if (existsSync(WORKTREES_ROOT)) {
    for (const repoEnt of readdirSync(WORKTREES_ROOT, { withFileTypes: true })) {
      if (!repoEnt.isDirectory() || !isSafeSegment(repoEnt.name)) continue;
      const repoDir = join(WORKTREES_ROOT, repoEnt.name);
      for (const wtEnt of readdirSync(repoDir, { withFileTypes: true })) {
        if (!wtEnt.isDirectory() || !isSafeSegment(wtEnt.name)) continue;
        const wtPath = join(repoDir, wtEnt.name);
        let mtime = '';
        try {
          mtime = statSync(wtPath).mtime.toISOString();
        } catch {}
        diskKeys.set(`${repoEnt.name}/${wtEnt.name}`, {
          repo: repoEnt.name,
          name: wtEnt.name,
          path: wtPath,
          mtime,
        });
      }
    }
  }

  const allKeys = new Set([...diskKeys.keys(), ...envMap.keys()]);
  for (const [key, list] of convByKey.entries()) {
    if (list.some((c) => !c.archived)) {
      allKeys.add(key);
    }
  }

  const effectiveActiveCid = activeConversationId || process.env.ANTIGRAVITY_CONVERSATION_ID || '';

  const items = await Promise.all(
    Array.from(allKeys).map(async (key) => {
      const [repo, name] = key.split('/');
      const diskInfo = diskKeys.get(key);
      const wtPath = diskInfo ? diskInfo.path : join(WORKTREES_ROOT, repo, name);
      const existsOnDisk = Boolean(diskInfo && existsSync(wtPath));
      const envInfo = envMap.get(key);
      const list = convByKey.get(key) || [];

      const topConvs = list.filter((c) => !c.isSubagent);
      const subConvs = list.filter((c) => c.isSubagent);
      const topUnarchived = topConvs.filter((c) => !c.archived).length;
      const subUnarchived = subConvs.filter((c) => !c.archived).length;

      const isCurrent =
        activeWorktreeKeys.has(key) ||
        (Boolean(effectiveActiveCid) && list.some((c) => c.id === effectiveActiveCid));

      const git = existsOnDisk
        ? await inspectDiskWorktree(wtPath)
        : {
            mainRepo: null,
            branch: '',
            branchProtected: false,
            dirtyCount: 0,
            unmergedCommits: 0,
            gitError: '',
          };

      let category;
      if (isCurrent) {
        category = 'current';
      } else if (!existsOnDisk) {
        category = 'ghost';
      } else if (topUnarchived > 0) {
        category = 'active';
      } else if (list.length === 0) {
        category = 'orphan';
      } else {
        category = 'archived';
      }

      const safeToAutoClean =
        !isCurrent &&
        (category === 'ghost' ||
          ((category === 'archived' || category === 'orphan') &&
            git.dirtyCount === 0 &&
            git.unmergedCommits === 0 &&
            !git.gitError));

      const lastActiveTime =
        topConvs[0]?.lastUserInputTime ||
        list[0]?.lastModifiedTime ||
        diskInfo?.mtime ||
        '';

      const primaryTitle =
        topConvs.find((c) => c.title)?.title ||
        list.find((c) => c.title)?.title ||
        '';

      return {
        key,
        repo,
        name,
        path: wtPath,
        existsOnDisk,
        inProjectJson: Boolean(envInfo),
        projectNames: envInfo ? Array.from(envInfo.projectNames) : [],
        primaryTitle,
        conversations: list.map((c) => ({
          id: c.id,
          title: c.title,
          isSubagent: c.isSubagent,
          archived: c.archived,
          lastUserInputTime: c.lastUserInputTime,
        })),
        topTotal: topConvs.length,
        topUnarchived,
        subTotal: subConvs.length,
        subUnarchived,
        isCurrent,
        category,
        safeToAutoClean,
        lastActiveTime,
        ...git,
      };
    }),
  );

  const CATEGORY_ORDER = { current: 0, active: 1, orphan: 2, archived: 3, ghost: 4 };
  items.sort((a, b) => {
    const ca = CATEGORY_ORDER[a.category] ?? 9;
    const cb = CATEGORY_ORDER[b.category] ?? 9;
    if (ca !== cb) return ca - cb;
    return (b.lastActiveTime || '').localeCompare(a.lastActiveTime || '');
  });

  const activeRepos = new Set();
  for (const uri of activeWorkspaceUris) {
    const parsed = parseWorktreeUri(uri);
    if (parsed) {
      activeRepos.add(parsed.repo);
    } else if (typeof uri === 'string' && uri.startsWith('file://')) {
      try {
        const base = basename(fileURLToPath(uri));
        if (base) activeRepos.add(base);
      } catch {}
    }
  }

  const repos = Array.from(new Set(items.map((i) => i.repo))).sort((a, b) => {
    const aAct = activeRepos.has(a) ? 0 : 1;
    const bAct = activeRepos.has(b) ? 0 : 1;
    if (aAct !== bAct) return aAct - bAct;
    return a.localeCompare(b);
  });

  const summary = {
    total: items.length,
    safeCount: items.filter((i) => i.safeToAutoClean).length,
    ghostCount: items.filter((i) => i.category === 'ghost').length,
    activeCount: items.filter((i) => i.category === 'active' || i.category === 'current').length,
    archivedCount: items.filter((i) => i.category === 'archived').length,
    orphanCount: items.filter((i) => i.category === 'orphan').length,
  };

  return { repos, activeRepos: Array.from(activeRepos), items, summary };
}

async function cleanupSingleWorktree({
  repo,
  name,
  mode = 'permanent',
  deleteBranch = true,
  force = false,
  activeConversationId = '',
  activeWorkspaceUris = [],
}) {
  const wtPath = resolveWorktreePath(repo, name);
  const key = `${repo}/${name}`;

  const snap = await scanAllWorktrees({ activeConversationId, activeWorkspaceUris });
  const item = snap.items.find((i) => i.key === key);
  if (!item) {
    return { ok: true, key, message: '未发现残留项，无需清理', steps: [] };
  }
  if (item.isCurrent) {
    throw new Error('当前正在使用的会话/Worktree 已锁定保护，请先切到其他对话再删。');
  }
  if (item.existsOnDisk && (item.dirtyCount > 0 || item.unmergedCommits > 0) && !force) {
    const reasons = [];
    if (item.dirtyCount > 0) reasons.push(`${item.dirtyCount} 处未提交改动`);
    if (item.unmergedCommits > 0) reasons.push(`${item.unmergedCommits} 个未合入提交`);
    throw new Error(`检测到 ${reasons.join('、')}，为防丢代码已拦截；确认放弃请勾选“强制删除”。`);
  }

  const steps = [];

  const orderedConvs = [
    ...item.conversations.filter((c) => c.isSubagent),
    ...item.conversations.filter((c) => !c.isSubagent),
  ];
  if (mode === 'permanent') {
    let deletedConvs = 0;
    for (const c of orderedConvs) {
      await callConversationService('DeleteConversation', { conversationId: c.id });
      deletedConvs += 1;
    }
    if (deletedConvs > 0) {
      steps.push(`永久删除会话 ${deletedConvs} 条`);
    }
  } else {
    let archivedConvs = 0;
    for (const c of orderedConvs) {
      if (c.archived) continue;
      await callConversationService('UpdateConversation', {
        conversationId: c.id,
        annotations: { archived: true },
      });
      archivedConvs += 1;
    }
    if (archivedConvs > 0) {
      steps.push(`归档会话 ${archivedConvs} 条`);
    }
  }

  if (item.existsOnDisk && existsSync(wtPath)) {
    if (!item.mainRepo) {
      throw new Error('无法定位主 Git 仓库，已中止删除目录。');
    }
    const rmArgs = ['worktree', 'remove'];
    if (force) rmArgs.push('--force');
    rmArgs.push(wtPath);
    const rmRes = await runGit(rmArgs, item.mainRepo);
    if (!rmRes.ok) {
      throw new Error(`git worktree remove 失败: ${rmRes.stderr.trim()}`);
    }
    steps.push('已删磁盘 worktree');

    if (deleteBranch && item.branch && item.branch !== 'HEAD' && !item.branchProtected) {
      const delBr = await runGit(['branch', '-D', item.branch], item.mainRepo);
      if (delBr.ok) {
        steps.push(`已删本地分支 ${item.branch}`);
      } else {
        steps.push(`分支删除失败(${delBr.stderr.trim()})`);
      }
    }
    await runGit(['worktree', 'prune'], item.mainRepo);
  }

  const pruned = pruneProjectEnvironmentsForKeys(new Set([key]));
  if (pruned.removed > 0) {
    steps.push(`清理项目配置 environment ${pruned.removed} 条`);
  }

  return {
    ok: true,
    key,
    steps,
    message: steps.length > 0 ? steps.join(' · ') : '已清理完成',
  };
}

const app = new SidecarApp();

const NO_CACHE_HEADERS = { 'Cache-Control': 'no-store, max-age=0' };

app.page(
  '/',
  () =>
    new Response(readFileSync(join(__dirname, 'ui.html'), 'utf-8'), {
      contentType: 'text/html; charset=utf-8',
      headers: NO_CACHE_HEADERS,
    }),
);

for (const [route, [filepath, contentType]] of Object.entries(STATIC_ASSETS)) {
  app.page(
    route,
    () =>
      new Response(readFileSync(filepath, 'utf-8'), {
        contentType,
        headers: NO_CACHE_HEADERS,
      }),
  );
}

app.api(
  '/api/worktrees',
  async (data) => {
    let activeWorkspaceUris = [];
    if (typeof data.activeWorkspaces === 'string' && data.activeWorkspaces.trim()) {
      try {
        const parsed = JSON.parse(data.activeWorkspaces);
        if (Array.isArray(parsed)) activeWorkspaceUris = parsed;
      } catch {}
    }
    return scanAllWorktrees({
      activeConversationId: typeof data.activeConversationId === 'string' ? data.activeConversationId : '',
      activeWorkspaceUris,
    });
  },
  'GET',
);

app.api('/api/delete', async (data) => {
  const mode = data.mode === 'archive' ? 'archive' : 'permanent';
  return cleanupSingleWorktree({
    repo: data.repo,
    name: data.name,
    mode,
    deleteBranch: data.deleteBranch !== false,
    force: Boolean(data.force),
    activeConversationId: typeof data.activeConversationId === 'string' ? data.activeConversationId : '',
    activeWorkspaceUris: Array.isArray(data.activeWorkspaceUris) ? data.activeWorkspaceUris : [],
  });
});

app.api('/api/clean-safe', async (data) => {
  const mode = data.mode === 'permanent' ? 'permanent' : 'archive';
  const repoFilter = typeof data.repo === 'string' && data.repo && data.repo !== '__all__' ? data.repo : '';
  const activeConversationId =
    typeof data.activeConversationId === 'string' ? data.activeConversationId : '';
  const activeWorkspaceUris = Array.isArray(data.activeWorkspaceUris) ? data.activeWorkspaceUris : [];

  const snap = await scanAllWorktrees({ activeConversationId, activeWorkspaceUris });
  const targets = snap.items.filter(
    (item) => item.safeToAutoClean && (!repoFilter || item.repo === repoFilter),
  );

  const results = [];
  const errors = [];
  for (const item of targets) {
    try {
      const res = await cleanupSingleWorktree({
        repo: item.repo,
        name: item.name,
        mode,
        deleteBranch: data.deleteBranch !== false,
        force: false,
        activeConversationId,
        activeWorkspaceUris,
      });
      results.push(res);
    } catch (err) {
      errors.push({ key: item.key, error: err.message });
    }
  }

  return {
    ok: errors.length === 0,
    cleanedCount: results.length,
    errorCount: errors.length,
    results,
    errors,
  };
});

app.run();
