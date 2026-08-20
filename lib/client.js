/**
 * dsh-plugin-file-preview — Client 端（浏览器侧）
 *
 * 1) 从会话 timeline 的 location data 读取产出文件（复用内置 deliverables 的
 *    produced 数据：历史会话重放 + 实时更新都覆盖）；
 * 2) 在右侧 details 面板（layout 第三栏）渲染文件列表；
 * 3) 点击文件后 fetch Node 端路由 /dsh-file-preview/read 读内容并内嵌预览；
 * 4) 输入框工具区提供「📂 文件」按钮打开面板，面板头部 ✕ 关闭。
 */

window.__ModuleLoader__.load({
  id: 'dsh-plugin-file-preview',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    let react = require('react');

    const NS = 'file-preview';

    // ------------------------------------------------------------------
    // i18n 字典（最小）
    // ------------------------------------------------------------------
    const zh = {
      'panel.title': '产出文件',
      'panel.empty': '本会话还没有产出文件\n（创建/修改的文件会出现在这里）',
      'panel.open': '打开文件面板',
      'panel.close': '关闭',
      'preview.loading': '加载中…',
      'preview.error': '无法预览',
      'preview.binary': '该类型不支持内嵌预览',
    };
    const en = {
      'panel.title': 'Produced Files',
      'panel.empty': 'No produced files in this session yet\n(files created/modified appear here)',
      'panel.open': 'Open file panel',
      'panel.close': 'Close',
      'preview.loading': 'Loading…',
      'preview.error': 'Preview unavailable',
      'preview.binary': 'Inline preview not supported for this type',
    };

    // ------------------------------------------------------------------
    // 从会话 timeline 的 location data 收集产出文件
    // 内置 deliverables 把每轮成功修改的文件路径存进 turn location data：
    //   key = 'deliverables'，value = { produced: [{ seq, path }, ...] }
    // 历史会话重放会重建这些数据，所以既覆盖历史文件也覆盖实时新文件。
    // ------------------------------------------------------------------
    function collectProduced(timeline) {
      const out = [];
      const turnOrder = timeline?.turnOrder ?? [];
      for (const turn of turnOrder) {
        const store = timeline?.turns?.get?.(turn)?.data;
        const dl = store?.get?.('deliverables');
        const produced = dl?.value?.produced ?? [];
        for (const item of produced) {
          // 兼容 { seq, path } 对象与纯字符串两种形态
          const p = typeof item === 'string' ? item : item?.path;
          if (typeof p === 'string' && p.length > 0 && !out.includes(p)) out.push(p);
        }
      }
      return out;
    }

    // ------------------------------------------------------------------
    // 预览工具
    // ------------------------------------------------------------------
    function apiBase() {
      if (typeof location !== 'undefined' && location.origin && location.origin.startsWith('http')) {
        return location.origin;
      }
      return 'http://127.0.0.1:' + (typeof location !== 'undefined' && location.port ? location.port : '55000');
    }

    function readUrl(cwd, path) {
      return (
        apiBase() +
        '/dsh-file-preview/read?cwd=' +
        encodeURIComponent(cwd) +
        '&path=' +
        encodeURIComponent(path)
      );
    }

    function listUrl(cwd) {
      return apiBase() + '/dsh-file-preview/list?cwd=' + encodeURIComponent(cwd);
    }

    function revealUrl(cwd, path) {
      return (
        apiBase() +
        '/dsh-file-preview/reveal?cwd=' +
        encodeURIComponent(cwd) +
        '&path=' +
        encodeURIComponent(path)
      );
    }

    // 在系统文件管理器中显示文件所在文件夹（macOS Finder / Windows 资源管理器 / Linux 文件管理器）
    async function revealInFolder(cwd, path) {
      try {
        const r = await fetch(revealUrl(cwd, path));
        if (!r.ok) throw new Error('HTTP ' + r.status);
      } catch (err) {
        console.warn('[dsh-plugin-file-preview] reveal 失败:', err?.message ?? err);
      }
    }

    const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico'];
    const TEXT_EXTS = [
      'txt', 'md', 'markdown', 'json', 'jsonl', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx',
      'css', 'scss', 'less', 'csv', 'tsv', 'xml', 'yaml', 'yml', 'toml', 'py', 'sh', 'bash',
      'zsh', 'sql', 'java', 'c', 'h', 'cpp', 'hpp', 'go', 'rs', 'rb', 'php', 'swift', 'kt',
      'dart', 'lua', 'r', 'log', 'diff', 'patch', 'env', 'ini', 'conf', 'ipynb',
    ];

    async function loadPreview(path, cwd) {
      const ext = (path.split('.').pop() || '').toLowerCase();
      const url = readUrl(cwd, path);
      if (IMAGE_EXTS.includes(ext)) return { kind: 'image', url };
      if (ext === 'pdf') {
        // 用 blob URL 渲染，避免 iframe 直连 http 被 Electron 拦截
        const blob = await fetch(url).then((r) => {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.blob();
        });
        const objUrl = URL.createObjectURL(blob);
        return { kind: 'pdf', url: objUrl };
      }
      if (ext === 'xlsx' || ext === 'xls') {
        // Node 端已解析为 HTML 表格，直接内嵌渲染
        const text = await fetch(url).then((r) => {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.text();
        });
        return { kind: 'html', text };
      }
      if (ext === 'html' || ext === 'htm') {
        const text = await fetch(url).then((r) => {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.text();
        });
        return { kind: 'html', text };
      }
      if (TEXT_EXTS.includes(ext)) {
        const text = await fetch(url).then((r) => {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.text();
        });
        const max = 300000;
        return { kind: 'text', text: text.length > max ? text.slice(0, max) + '\n…(内容过长已截断)' : text };
      }
      try {
        const text = await fetch(url).then((r) => {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.text();
        });
        return { kind: 'text', text: text.slice(0, 50000), binary: true };
      } catch {
        return { kind: 'binary' };
      }
    }

    // ------------------------------------------------------------------
    // 样式（轻量，跟随主题 token）
    // ------------------------------------------------------------------
    const styles = {
      panel: {
        display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0,
        background: 'var(--dsw-alias-bg-layer-1, #f7f7f8)',
        color: 'var(--dsw-alias-label-primary, #1f2328)',
        font: 'var(--dsw-font-xxs-12, 12px/1.5 system-ui, sans-serif)',
      },
      header: {
        padding: '8px 12px', borderBottom: '1px solid var(--dsw-alias-border-l2, #e4e6e8)',
        fontWeight: 600, fontSize: 12, display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0,
      },
      headerTitle: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      closeBtn: {
        border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 13,
        color: 'var(--dsw-alias-label-secondary, #57606a)', padding: '2px 6px', borderRadius: 4,
        flexShrink: 0,
      },
      list: { flex: 1, overflowY: 'auto', padding: '6px 8px', minHeight: 0 },
      item: {
        display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', borderRadius: 6,
        cursor: 'pointer', fontSize: 12, color: 'var(--dsw-alias-label-primary, #1f2328)',
        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
      },
      itemActive: {
        background: 'var(--dsw-alias-interactive-bg-hover, #eceef0)',
        color: 'var(--dsw-alias-state-business-primary, #2563eb)',
      },
      revealBtn: {
        border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 12,
        padding: '2px 4px', borderRadius: 4, marginLeft: 'auto', flexShrink: 0,
        color: 'var(--dsw-alias-label-secondary, #57606a)',
      },
      empty: { padding: '16px 12px', color: 'var(--dsw-alias-label-tertiary, #8b9198)', fontSize: 12, whiteSpace: 'pre-line' },
      preview: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', borderTop: '1px solid var(--dsw-alias-border-l2, #e4e6e8)' },
      previewHeader: { padding: '8px 12px', fontSize: 11, color: 'var(--dsw-alias-label-secondary, #57606a)', borderBottom: '1px solid var(--dsw-alias-border-l1, #eef0f2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      frame: { flex: 1, border: 0, width: '100%', minHeight: 0, background: '#fff' },
      pre: { flex: 1, overflow: 'auto', margin: 0, padding: '10px 12px', fontSize: 12, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-all', background: 'var(--dsw-alias-bg-base, #ffffff)' },
      icon: { fontSize: 14, flexShrink: 0 },
      button: {
        display: 'flex', alignItems: 'center', gap: 4, padding: '4px 10px', borderRadius: 6,
        border: '1px solid var(--dsw-alias-border-l2, #d0d7de)', background: 'transparent',
        cursor: 'pointer', fontSize: 12, color: 'var(--dsw-alias-label-primary, #1f2328)',
      },
    };

    // ------------------------------------------------------------------
    // 面板组件
    // ------------------------------------------------------------------
    function FilePreviewPanel(props) {
      const sessionId = props.sessionId;
      const useSession = props.useSession;
      const useSessions = props.useSessions;
      const closePanel = props.closePanel;
      const t = props.t;

      // 产出文件：订阅会话 timeline（deliverables 记录的 write/edit 工具产出）
      const timeline = useSession ? useSession((s) => s?.chat?.timeline) : undefined;
      const produced = react.useMemo(() => collectProduced(timeline), [timeline]);

      // 会话 cwd（预览 fetch 用）
      const cwd = useSessions ? useSessions((s) => s?.byId?.[sessionId]?.cwd) ?? '' : '';

      // 补充数据源：扫描 cwd 下最近修改的文件（覆盖 run_code/bash 等方式创建的文件）
      const [recent, setRecent] = react.useState([]);
      react.useEffect(() => {
        if (!cwd) return;
        let cancelled = false;
        setRecent([]);
        fetch(listUrl(cwd))
          .then((r) => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))))
          .then((d) => { if (!cancelled) setRecent(Array.isArray(d?.files) ? d.files : []); })
          .catch(() => { if (!cancelled) setRecent([]); });
        return () => { cancelled = true; };
      }, [cwd]);

      // 合并：deliverables 产出优先（绝对路径保留；相对路径要求存在于扫描结果，
      // 防止工具记录但实际不存在的「幽灵文件」），扫描结果补充
      const fileList = react.useMemo(() => {
        const seen = new Set();
        const list = [];
        const recentPaths = new Set((recent || []).map((f) => f?.path));
        for (const p of produced) {
          const normalized = p.startsWith('./') ? p.slice(2) : p;
          const keep = p.startsWith('/') || recentPaths.has(p) || recentPaths.has(normalized);
          if (keep && !seen.has(p)) { seen.add(p); list.push({ path: p, produced: true }); }
        }
        for (const f of recent) {
          if (typeof f?.path === 'string' && !seen.has(f.path)) {
            seen.add(f.path);
            list.push({ path: f.path, produced: false, mtime: f.mtime });
          }
        }
        return list;
      }, [produced, recent]);

      const [selected, setSelected] = react.useState(null);
      const [preview, setPreview] = react.useState({ loading: false, kind: null, url: null, text: null, error: null });

      react.useEffect(() => {
        if (!selected) {
          setPreview({ loading: false, kind: null });
          return;
        }
        let cancelled = false;
        setPreview({ loading: true, kind: null });
        loadPreview(selected, cwd)
          .then((p) => { if (!cancelled) setPreview({ loading: false, ...p }); })
          .catch((err) => { if (!cancelled) setPreview({ loading: false, kind: 'error', text: String(err?.message ?? err) }); });
        return () => { cancelled = true; };
      }, [selected, cwd]);

      const title = (t && t('panel.title')) || '产出文件';
      const emptyText = (t && t('panel.empty')) || '本会话还没有产出文件\n（创建/修改的文件会出现在这里）';
      const closeLabel = (t && t('panel.close')) || '关闭';

      const items = fileList.map((f) =>
        react.createElement(
          'div',
          {
            key: f.path,
            onClick: () => setSelected(f.path === selected ? null : f.path),
            style: { ...styles.item, ...(f.path === selected ? styles.itemActive : null) },
            title: f.path,
          },
          react.createElement('span', { style: styles.icon }, '📄'),
          react.createElement('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', flex: 1, minWidth: 0 } }, f.path),
          react.createElement(
            'button',
            {
              onClick: (ev) => { ev.stopPropagation(); revealInFolder(cwd, f.path); },
              style: styles.revealBtn,
              title: '在文件夹中显示',
            },
            '📁'
          )
        )
      );

      let previewBody = null;
      if (preview.loading) {
        previewBody = react.createElement('div', { style: styles.empty }, (t && t('preview.loading')) || '加载中…');
      } else if (preview.kind === 'image') {
        previewBody = react.createElement(
          'div', { style: { flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--dsw-alias-bg-base, #fff)' } },
          react.createElement('img', { src: preview.url, style: { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' } })
        );
      } else if (preview.kind === 'pdf') {
        previewBody = react.createElement('iframe', { src: preview.url, style: styles.frame, title: selected || 'pdf' });
      } else if (preview.kind === 'html') {
        previewBody = react.createElement('iframe', { sandbox: '', srcDoc: preview.text, style: styles.frame, title: selected || 'html' });
      } else if (preview.kind === 'text') {
        previewBody = react.createElement('pre', { style: styles.pre }, preview.text);
      } else if (preview.kind === 'binary') {
        previewBody = react.createElement('div', { style: styles.empty }, (t && t('preview.binary')) || '该类型不支持内嵌预览');
      } else if (preview.kind === 'error') {
        const friendly = preview.text && preview.text.includes('ENOENT')
          ? '文件不存在或已被移动'
          : ((t && t('preview.error')) || '无法预览') + ': ' + preview.text;
        previewBody = react.createElement('div', { style: styles.empty }, friendly);
      }

      return react.createElement(
        'div', { style: styles.panel },
        react.createElement(
          'div', { style: styles.header },
          react.createElement('span', { style: styles.icon }, '📂'),
          react.createElement('span', { style: styles.headerTitle }, title),
          react.createElement(
            'button',
            { onClick: () => closePanel && closePanel(), style: styles.closeBtn, title: closeLabel },
            '✕'
          )
        ),
        fileList.length === 0
          ? react.createElement('div', { style: styles.empty }, emptyText)
          : react.createElement('div', { style: styles.list }, ...items),
        selected
          ? react.createElement(
              'div', { style: styles.preview },
              react.createElement('div', { style: styles.previewHeader }, selected),
              previewBody
            )
          : null
      );
    }

    // ------------------------------------------------------------------
    // 打开按钮（输入框工具区）
    // ------------------------------------------------------------------
    function OpenPanelButton(props) {
      return react.createElement(
        'button',
        {
          onClick: () => props.openPanel && props.openPanel(),
          style: styles.button,
          title: (props.t && props.t('panel.open')) || '打开文件面板',
        },
        '📂',
        react.createElement('span', null, (props.t && props.t('panel.open')) || '文件')
      );
    }

    // ------------------------------------------------------------------
    // 插件主体
    // ------------------------------------------------------------------
    const inject = ['conversationEvents', 'locale', 'slots'];

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'file-preview: dictionaries');

      let layout = null;
      try { layout = ctx.get('layout'); } catch {}
      if (!layout && ctx.layout) { try { layout = ctx.layout; } catch {} }

      ctx.slots.inject('details', () =>
        ctx.slots.register(
          {
            name: 'details',
            id: 'file-preview',
            // 内置 DetailsPanel 已在 priority 0 占用此单插槽；用更低优先级覆盖它（框架规则：lowest renders）
            priority: -10,
            order: 30,
            locale: NS,
            inject: () => ({ closePanel: () => { try { layout.closeDetails(); } catch {} } }),
          },
          FilePreviewPanel
        )
      );

      if (layout && layout.openDetails) {
        ctx.slots.inject('conversation.input.dock', () =>
          ctx.slots.register(
            {
              name: 'conversation.input.dock',
              id: 'file-preview-open',
              order: 30,
              locale: NS,
              inject: () => ({ openPanel: () => layout.openDetails() }),
            },
            OpenPanelButton
          )
        );
      }
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});
