(function () {
  const state = {
    repos: [],
    activeRepos: [],
    items: [],
    summary: null,
    selectedRepo: '__all__',
    filter: 'all',
    activeWorkspaceUris: [],
    busyKeys: new Set(),
    batchBusy: false,
    openConfirm: null, // { key, mode: 'permanent' | 'archive' }
  };

  const elSummary = document.getElementById('summary-badge');
  const elRepoSelect = document.getElementById('repo-select');
  const elBtnRefresh = document.getElementById('btn-refresh');
  const elBtnBatchOpen = document.getElementById('btn-batch-open');
  const elBatchConfirm = document.getElementById('batch-confirm');
  const elBatchConfirmTitle = document.getElementById('batch-confirm-title');
  const elBtnBatchCancel = document.getElementById('btn-batch-cancel');
  const elBtnBatchConfirm = document.getElementById('btn-batch-confirm');
  const elFilterTabs = document.getElementById('filter-tabs');
  const elToast = document.getElementById('toast');
  const elList = document.getElementById('list');

  let toastTimer = null;

  function showToast(message, isError = false) {
    elToast.textContent = message;
    elToast.className = `toast ${isError ? 'is-err' : 'is-ok'}`;
    elToast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      elToast.hidden = true;
    }, 5000);
  }

  function sidecarFetch(path, options) {
    if (window.sidecar && typeof window.sidecar.fetch === 'function') {
      return window.sidecar.fetch(path, options);
    }
    return fetch(path, options);
  }

  function currentConversationId() {
    return (window.sidecar && window.sidecar.conversationId) || '';
  }

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'className') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') {
        node.addEventListener(k.slice(2).toLowerCase(), v);
      } else if (k === 'disabled' || k === 'checked' || k === 'hidden') {
        node[k] = Boolean(v);
      } else {
        node.setAttribute(k, String(v));
      }
    }
    for (const child of children) {
      if (child === null || child === undefined || child === false) continue;
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
  }

  function categoryBadge(cat) {
    switch (cat) {
      case 'current':
        return el('span', { className: 'pill pill-current', text: '当前会话' });
      case 'active':
        return el('span', { className: 'pill pill-active', text: '活跃中' });
      case 'archived':
        return el('span', { className: 'pill pill-archived', text: '已归档' });
      case 'orphan':
        return el('span', { className: 'pill pill-orphan', text: '孤儿目录' });
      case 'ghost':
        return el('span', { className: 'pill pill-ghost', text: '幽灵残留' });
      default:
        return el('span', { className: 'pill pill-muted', text: cat });
    }
  }

  function getFilteredItems() {
    return state.items.filter((item) => {
      if (state.selectedRepo !== '__all__' && item.repo !== state.selectedRepo) return false;
      if (state.filter === 'safe') return item.safeToAutoClean;
      if (state.filter === 'active') return item.category === 'active' || item.category === 'current';
      if (state.filter === 'ghost') return item.category === 'ghost' || item.category === 'orphan';
      return true;
    });
  }

  function getSafeItemsForSelectedRepo() {
    return state.items.filter(
      (item) =>
        item.safeToAutoClean &&
        (state.selectedRepo === '__all__' || item.repo === state.selectedRepo),
    );
  }

  function renderRepoSelect() {
    const prev = state.selectedRepo;
    elRepoSelect.textContent = '';
    elRepoSelect.appendChild(
      el('option', { value: '__all__', text: `全部仓库 (${state.items.length})` }),
    );
    for (const repo of state.repos) {
      const cnt = state.items.filter((i) => i.repo === repo).length;
      const suffix = state.activeRepos.includes(repo) ? ' · 当前' : '';
      elRepoSelect.appendChild(el('option', { value: repo, text: `${repo} (${cnt})${suffix}` }));
    }
    if (prev !== '__all__' && !state.repos.includes(prev)) {
      state.selectedRepo = '__all__';
    }
    elRepoSelect.value = state.selectedRepo;
  }

  function renderHeader() {
    const safeList = getSafeItemsForSelectedRepo();
    const total =
      state.selectedRepo === '__all__'
        ? state.items.length
        : state.items.filter((i) => i.repo === state.selectedRepo).length;
    elSummary.textContent = `共 ${total} · 可安全清理 ${safeList.length}`;
    elBtnBatchOpen.textContent = `一键清理安全项 (${safeList.length})`;
    elBtnBatchOpen.disabled = safeList.length === 0 || state.batchBusy;

    for (const tab of elFilterTabs.querySelectorAll('.tab')) {
      tab.classList.toggle('is-active', tab.dataset.filter === state.filter);
    }
  }

  function renderConfirmPanel(item, mode) {
    const isPerm = mode === 'permanent';
    const hasRisk = item.existsOnDisk && (item.dirtyCount > 0 || item.unmergedCommits > 0);
    const convCount = item.conversations.length;
    const unarchCount = item.topUnarchived + item.subUnarchived;

    const effects = [];
    if (isPerm && convCount > 0) effects.push(`永久删除 ${convCount} 条会话（不可恢复）`);
    if (!isPerm && unarchCount > 0) effects.push(`归档 ${unarchCount} 条未归档会话（保留记录）`);
    if (item.existsOnDisk) effects.push('删除磁盘 worktree 目录');
    if (item.inProjectJson) effects.push('移除项目 environment 配置');

    let deleteBranch = Boolean(item.branch && item.branch !== 'HEAD' && !item.branchProtected);
    let forceDelete = false;

    const btnConfirm = el('button', {
      className: `btn btn-sm ${isPerm ? 'btn-danger' : 'btn-primary'}`,
      type: 'button',
      disabled: hasRisk || state.busyKeys.has(item.key),
      text: isPerm ? '确认永久删除' : '确认归档清理',
      onClick: async () => {
        await executeSingleCleanup(item, { mode, deleteBranch, force: forceDelete });
      },
    });

    const boxChildren = [
      el('div', {
        className: 'confirm-title',
        text: isPerm ? `永久删除 ${item.name}？` : `归档并清理 ${item.name}？`,
      }),
      el('div', {
        className: 'confirm-desc',
        text: `将执行：${effects.join(' + ') || '清理残留元数据'}`,
      }),
    ];

    if (item.existsOnDisk && item.branch && item.branch !== 'HEAD') {
      const cbBranch = el('input', {
        type: 'checkbox',
        checked: deleteBranch,
        disabled: item.branchProtected,
      });
      cbBranch.addEventListener('change', () => {
        deleteBranch = cbBranch.checked;
      });
      boxChildren.push(
        el('label', { className: 'check-label' }, [
          cbBranch,
          el('span', {
            text: item.branchProtected
              ? `保护分支 ${item.branch}（已锁定，不会删除）`
              : `同时删除本地 Git 分支 ${item.branch}`,
          }),
        ]),
      );
    }

    if (hasRisk) {
      const warnParts = [];
      if (item.dirtyCount > 0) warnParts.push(`${item.dirtyCount} 处未提交改动`);
      if (item.unmergedCommits > 0) warnParts.push(`${item.unmergedCommits} 个未合入提交`);
      const cbForce = el('input', { type: 'checkbox', checked: false });
      cbForce.addEventListener('change', () => {
        forceDelete = cbForce.checked;
        btnConfirm.disabled = !forceDelete;
      });
      boxChildren.push(
        el('label', { className: 'check-label is-warn' }, [
          cbForce,
          el('span', { text: `确认放弃 ${warnParts.join('、')}（强制删除）` }),
        ]),
      );
    }

    boxChildren.push(
      el('div', { className: 'confirm-actions' }, [
        el('button', {
          className: 'btn btn-ghost btn-sm',
          type: 'button',
          text: '取消',
          onClick: () => {
            state.openConfirm = null;
            renderList();
          },
        }),
        btnConfirm,
      ]),
    );

    return el('div', { className: `confirm-box ${isPerm ? '' : 'is-archive'}` }, boxChildren);
  }

  function renderCard(item) {
    const busy = state.busyKeys.has(item.key);
    const meta = [el('span', { className: 'pill pill-muted', text: item.repo })];

    if (item.existsOnDisk) {
      if (item.branch) {
        meta.push(el('span', { className: 'pill pill-muted', text: `分支: ${item.branch}` }));
      }
      if (item.gitError) {
        meta.push(el('span', { className: 'pill pill-danger', text: item.gitError }));
      } else if (item.dirtyCount === 0 && item.unmergedCommits === 0) {
        meta.push(el('span', { className: 'pill pill-ok', text: 'Git 干净' }));
      } else {
        if (item.dirtyCount > 0) {
          meta.push(el('span', { className: 'pill pill-warn', text: `${item.dirtyCount} 处未提交` }));
        }
        if (item.unmergedCommits > 0) {
          meta.push(el('span', { className: 'pill pill-warn', text: `${item.unmergedCommits} 未合入提交` }));
        }
      }
    } else {
      meta.push(el('span', { className: 'pill pill-muted', text: '目录已删除' }));
    }

    const convText =
      item.conversations.length === 0
        ? '会话 0'
        : `主会话 ${item.topTotal}` +
          (item.subTotal > 0 ? ` · 子会话 ${item.subTotal}` : '') +
          (item.subUnarchived > 0 ? ` (${item.subUnarchived}漏归档)` : '');
    meta.push(el('span', { className: 'pill pill-muted', text: convText }));

    if (item.inProjectJson && !item.existsOnDisk) {
      meta.push(el('span', { className: 'pill pill-danger', text: '残留 Environment' }));
    }

    const cardChildren = [
      el('div', { className: 'card-head' }, [
        el('div', { className: 'card-name-wrap' }, [
          el('div', { className: 'card-name', text: item.name }),
          item.primaryTitle ? el('div', { className: 'card-title', text: item.primaryTitle }) : null,
        ]),
        categoryBadge(item.category),
      ]),
      el('div', { className: 'card-meta' }, meta),
    ];

    if (item.isCurrent) {
      cardChildren.push(
        el('div', { className: 'card-actions' }, [
          el('span', { className: 'lock-note', text: '当前对话正在此 Worktree 运行，已锁定保护' }),
        ]),
      );
    } else {
      const canArchive = item.conversations.length > 0;
      const actions = [];
      if (canArchive) {
        actions.push(
          el('button', {
            className: 'btn btn-sm',
            type: 'button',
            disabled: busy,
            text: busy ? '处理中…' : '归档并删目录',
            onClick: () => {
              state.openConfirm =
                state.openConfirm &&
                state.openConfirm.key === item.key &&
                state.openConfirm.mode === 'archive'
                  ? null
                  : { key: item.key, mode: 'archive' };
              renderList();
            },
          }),
        );
      }
      actions.push(
        el('button', {
          className: 'btn btn-danger btn-sm',
          type: 'button',
          disabled: busy,
          text: busy ? '处理中…' : '永久删除',
          onClick: () => {
            state.openConfirm =
              state.openConfirm &&
              state.openConfirm.key === item.key &&
              state.openConfirm.mode === 'permanent'
                ? null
                : { key: item.key, mode: 'permanent' };
            renderList();
          },
        }),
      );
      cardChildren.push(el('div', { className: 'card-actions' }, actions));
    }

    if (state.openConfirm && state.openConfirm.key === item.key) {
      cardChildren.push(renderConfirmPanel(item, state.openConfirm.mode));
    }

    return el(
      'article',
      { className: `card ${item.isCurrent ? 'card-current' : ''}` },
      cardChildren,
    );
  }

  function renderList() {
    renderHeader();
    const items = getFilteredItems();
    elList.textContent = '';
    if (items.length === 0) {
      elList.appendChild(
        el('div', { className: 'empty', text: '当前筛选下干干净净，没有需要处理的 Worktree。' }),
      );
      return;
    }
    for (const item of items) {
      elList.appendChild(renderCard(item));
    }
  }

  async function refresh() {
    elBtnRefresh.disabled = true;
    try {
      const qs = new URLSearchParams();
      const cid = currentConversationId();
      if (cid) qs.set('activeConversationId', cid);
      if (state.activeWorkspaceUris.length > 0) {
        qs.set('activeWorkspaces', JSON.stringify(state.activeWorkspaceUris));
      }
      const res = await sidecarFetch(`/api/worktrees?${qs.toString()}`, { method: 'GET' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      state.repos = data.repos || [];
      state.activeRepos = data.activeRepos || [];
      state.items = data.items || [];
      state.summary = data.summary || null;
      renderRepoSelect();
      renderList();
    } catch (err) {
      showToast(`扫描失败：${err.message}`, true);
    } finally {
      elBtnRefresh.disabled = false;
    }
  }

  async function executeSingleCleanup(item, { mode, deleteBranch, force }) {
    state.busyKeys.add(item.key);
    renderList();
    try {
      const res = await sidecarFetch('/api/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repo: item.repo,
          name: item.name,
          mode,
          deleteBranch,
          force,
          activeConversationId: currentConversationId(),
          activeWorkspaceUris: state.activeWorkspaceUris,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      state.openConfirm = null;
      showToast(`${item.name}：${data.message}`);
      await refresh();
    } catch (err) {
      showToast(`清理 ${item.name} 失败：${err.message}`, true);
    } finally {
      state.busyKeys.delete(item.key);
      renderList();
    }
  }

  async function executeBatchCleanup() {
    const modeInput = document.querySelector('input[name="batch-mode"]:checked');
    const mode = modeInput ? modeInput.value : 'permanent';
    state.batchBusy = true;
    elBtnBatchConfirm.disabled = true;
    try {
      const res = await sidecarFetch('/api/clean-safe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repo: state.selectedRepo,
          mode,
          deleteBranch: true,
          activeConversationId: currentConversationId(),
          activeWorkspaceUris: state.activeWorkspaceUris,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      elBatchConfirm.hidden = true;
      if (data.errorCount > 0) {
        showToast(
          `已清理 ${data.cleanedCount} 项，失败 ${data.errorCount} 项（首个错误：${data.errors[0].error}）`,
          true,
        );
      } else {
        showToast(`批量清理完成：共清理 ${data.cleanedCount} 项。`);
      }
      await refresh();
    } catch (err) {
      showToast(`批量清理失败：${err.message}`, true);
    } finally {
      state.batchBusy = false;
      elBtnBatchConfirm.disabled = false;
      renderHeader();
    }
  }

  elRepoSelect.addEventListener('change', () => {
    state.selectedRepo = elRepoSelect.value;
    elBatchConfirm.hidden = true;
    renderList();
  });

  elFilterTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.tab');
    if (!btn) return;
    state.filter = btn.dataset.filter || 'all';
    renderList();
  });

  elBtnRefresh.addEventListener('click', () => {
    void refresh();
  });

  elBtnBatchOpen.addEventListener('click', () => {
    const safeList = getSafeItemsForSelectedRepo();
    if (safeList.length === 0) return;
    const scope = state.selectedRepo === '__all__' ? '全部仓库' : state.selectedRepo;
    elBatchConfirmTitle.textContent = `确认清理「${scope}」中的 ${safeList.length} 个安全项？`;
    elBatchConfirm.hidden = !elBatchConfirm.hidden;
  });

  elBtnBatchCancel.addEventListener('click', () => {
    elBatchConfirm.hidden = true;
  });

  elBtnBatchConfirm.addEventListener('click', () => {
    void executeBatchCleanup();
  });

  async function init() {
    if (window.sidecar && typeof window.sidecar.getWorkspaceUris === 'function') {
      try {
        const uris = await window.sidecar.getWorkspaceUris();
        if (Array.isArray(uris)) state.activeWorkspaceUris = uris;
      } catch {}
    }
    if (window.sidecar && typeof window.sidecar.onWorkspaceChange === 'function') {
      window.sidecar.onWorkspaceChange((uris) => {
        if (Array.isArray(uris)) {
          state.activeWorkspaceUris = uris;
          void refresh();
        }
      });
    }
    await refresh();
  }

  void init();
})();
