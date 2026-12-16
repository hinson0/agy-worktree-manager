(function () {
  const state = {
    repos: [],
    activeRepos: [],
    items: [],
    summary: null,
    selectedRepo: '__all__',
    userSelectedRepo: false,
    filter: 'all',
    activeWorkspaceUris: [],
    busyKeys: new Set(),
    batchBusy: false,
    openConfirm: null, // { key, mode: 'permanent' | 'archive' }
  };

  const elSummary = document.getElementById('summary-badge');
  const elRepoSelect = document.getElementById('repo-select');
  const elBtnHelp = document.getElementById('btn-help');
  const elHelpPanel = document.getElementById('help-panel');
  const elBtnHelpClose = document.getElementById('btn-help-close');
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
        return el('span', {
          className: 'pill pill-current',
          text: '当前会话',
          title: '当前对话正在此 Worktree 运行，自动锁定不可删除',
        });
      case 'active':
        return el('span', {
          className: 'pill pill-active',
          text: '活跃中',
          title: '主对话尚未归档，批量清理会自动跳过',
        });
      case 'archived':
        return el('span', {
          className: 'pill pill-warn',
          text: '已归档 · 有残留',
          title: '您已手动归档，但磁盘目录与本地分支仍保留，新建会话时仍会显示该分支 / 历史 Worktree',
        });
      case 'orphan':
        return el('span', {
          className: 'pill pill-orphan',
          text: '孤儿目录',
          title: '关联对话已删空（0 条），但磁盘 Worktree、分支与项目配置仍残留',
        });
      case 'ghost':
        return el('span', {
          className: 'pill pill-ghost',
          text: '幽灵残留',
          title: '磁盘目录已删除，但仍残留未归档会话或失效的项目 Environment 配置',
        });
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
    if (!state.userSelectedRepo) {
      const currentRepo = state.activeRepos.find((r) => state.repos.includes(r));
      state.selectedRepo = currentRepo || '__all__';
    } else if (state.selectedRepo !== '__all__' && !state.repos.includes(state.selectedRepo)) {
      state.selectedRepo = '__all__';
      state.userSelectedRepo = false;
    }

    elRepoSelect.textContent = '';
    elRepoSelect.appendChild(
      el('option', { value: '__all__', text: `全部仓库 (${state.items.length})` }),
    );
    for (const repo of state.repos) {
      const cnt = state.items.filter((i) => i.repo === repo).length;
      const suffix = state.activeRepos.includes(repo) ? ' · 当前' : '';
      elRepoSelect.appendChild(el('option', { value: repo, text: `${repo} (${cnt})${suffix}` }));
    }
    elRepoSelect.value = state.selectedRepo;
  }

  function renderHeader() {
    const scoped =
      state.selectedRepo === '__all__'
        ? state.items
        : state.items.filter((i) => i.repo === state.selectedRepo);
    const safeList = scoped.filter((i) => i.safeToAutoClean);
    const activeCount = scoped.filter((i) => i.category === 'active' || i.category === 'current').length;
    const ghostCount = scoped.filter((i) => i.category === 'ghost' || i.category === 'orphan').length;

    elSummary.textContent = `共 ${scoped.length} · 可安全清理 ${safeList.length}`;
    elBtnBatchOpen.textContent = `一键清理安全项 (${safeList.length})`;
    elBtnBatchOpen.disabled = safeList.length === 0 || state.batchBusy;

    const tabMeta = {
      all: { label: `全部 (${scoped.length})`, tip: '显示当前仓库筛选下的全部 Worktree' },
      safe: { label: `可安全清理 (${safeList.length})`, tip: '已归档/孤儿且 Git 干净，或磁盘已删的幽灵项' },
      active: { label: `活跃中 (${activeCount})`, tip: '当前会话或主对话未归档的 Worktree' },
      ghost: { label: `幽灵/孤儿 (${ghostCount})`, tip: '目录已删但配置残留（幽灵），或对话已删但目录仍在（孤儿）' },
    };

    for (const tab of elFilterTabs.querySelectorAll('.tab')) {
      const key = tab.dataset.filter;
      tab.classList.toggle('is-active', key === state.filter);
      if (tabMeta[key]) {
        tab.textContent = tabMeta[key].label;
        tab.title = tabMeta[key].tip;
      }
    }
  }

  function renderConfirmPanel(item, mode) {
    const isPerm = mode === 'permanent';
    const hasRisk = item.existsOnDisk && (item.dirtyCount > 0 || item.unmergedCommits > 0);
    const convCount = item.conversations.length;
    const unarchCount = item.topUnarchived + item.subUnarchived;

    const bulletItems = [];
    if (isPerm) {
      if (convCount > 0) {
        bulletItems.push(
          el('li', {
            className: 'is-danger',
            text: `聊天记录永久删除（共 ${convCount} 条主/子会话，不可恢复、无法再搜到）`,
          }),
        );
      }
      bulletItems.push(
        el('li', {
          text: item.existsOnDisk
            ? '删除磁盘目录并清理项目配置，新建对话的「分支 / 历史 Worktree」列表不再残留'
            : '清理残留项目配置，新建对话的「历史 Worktree」列表不再残留',
        }),
      );
    } else {
      bulletItems.push(
        el('li', {
          className: 'is-ok',
          text:
            unarchCount > 0
              ? `聊天记录保留：${unarchCount} 条未归档主/子会话将标为已归档，仍可在「已归档对话」/ 搜索中只读回看`
              : '聊天记录保留：已在「已归档对话」中，仍可随时只读回看',
        }),
      );
      bulletItems.push(
        el('li', {
          text: item.existsOnDisk
            ? '删除磁盘目录释放空间并清理项目配置，新建对话的「分支 / 历史 Worktree」列表不再残留'
            : '清理残留项目配置，新建对话的「历史 Worktree」列表不再残留',
        }),
      );
    }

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
      el('ul', { className: 'confirm-bullets' }, bulletItems),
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

  function statusHintText(item) {
    if (item.category === 'archived') {
      const subNote = item.subUnarchived > 0 ? `（含 ${item.subUnarchived} 条漏归档子会话）` : '';
      return {
        text: `您已手动归档，但新建会话仍会显示该分支与历史 Worktree${subNote}，可在此删目录留记录或永久删除。`,
        danger: false,
      };
    }
    if (item.category === 'orphan') {
      return {
        text: '您已删除对话，但磁盘目录、分支与项目配置未清，新建会话仍会显示该分支与历史 Worktree。',
        danger: false,
      };
    }
    if (item.category === 'ghost') {
      return {
        text: '磁盘目录已删，但仍残留项目配置或漏归档会话，导致新建会话继续显示历史 Worktree。',
        danger: true,
      };
    }
    return null;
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

    const hint = statusHintText(item);
    const cardChildren = [
      el('div', { className: 'card-head' }, [
        el('div', { className: 'card-name-wrap' }, [
          el('div', { className: 'card-name', text: item.name }),
          item.primaryTitle ? el('div', { className: 'card-title', text: item.primaryTitle }) : null,
        ]),
        categoryBadge(item.category),
      ]),
      hint
        ? el('div', {
            className: `card-hint ${hint.danger ? 'is-danger' : ''}`,
            text: hint.text,
          })
        : null,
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
      const archiveBtnLabel =
        item.category === 'archived' && item.subUnarchived === 0 ? '删目录留记录' : '归档并删目录';
      const actions = [];
      if (canArchive) {
        actions.push(
          el('button', {
            className: 'btn btn-sm',
            type: 'button',
            disabled: busy,
            text: busy ? '处理中…' : archiveBtnLabel,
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
    const mode = modeInput ? modeInput.value : 'archive';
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
    state.userSelectedRepo = true;
    elBatchConfirm.hidden = true;
    renderList();
  });

  elFilterTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.tab');
    if (!btn) return;
    state.filter = btn.dataset.filter || 'all';
    renderList();
  });

  function toggleHelp(forceOpen) {
    const nextOpen = typeof forceOpen === 'boolean' ? forceOpen : elHelpPanel.hidden;
    elHelpPanel.hidden = !nextOpen;
    elBtnHelp.setAttribute('aria-expanded', String(nextOpen));
    elBtnHelp.classList.toggle('btn-primary', nextOpen);
    elBtnHelp.classList.toggle('btn-ghost', !nextOpen);
  }

  elBtnHelp.addEventListener('click', () => toggleHelp());
  elBtnHelpClose.addEventListener('click', () => toggleHelp(false));

  elBtnRefresh.addEventListener('click', () => {
    void refresh();
  });

  function syncBatchConfirmStyle() {
    const modeInput = document.querySelector('input[name="batch-mode"]:checked');
    const isPerm = modeInput && modeInput.value === 'permanent';
    elBatchConfirm.classList.toggle('is-archive', !isPerm);
    elBtnBatchConfirm.classList.toggle('btn-danger', Boolean(isPerm));
    elBtnBatchConfirm.classList.toggle('btn-primary', !isPerm);
    elBtnBatchConfirm.textContent = isPerm ? '确认永久删除' : '确认批量清理';
  }

  for (const radio of document.querySelectorAll('input[name="batch-mode"]')) {
    radio.addEventListener('change', syncBatchConfirmStyle);
  }

  elBtnBatchOpen.addEventListener('click', () => {
    const safeList = getSafeItemsForSelectedRepo();
    if (safeList.length === 0) return;
    const scope = state.selectedRepo === '__all__' ? '全部仓库' : state.selectedRepo;
    elBatchConfirmTitle.textContent = `确认清理「${scope}」中的 ${safeList.length} 个安全项？`;
    syncBatchConfirmStyle();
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
