/**
 * 注入 Antigravity 主窗口的零依赖 Shadow DOM 输入框内嵌状态栏脚本。
 *
 * @author Ateng
 * @since 2026-11-30
 */

(function initTokenLensInlineComposer(root) {
  'use strict';

  const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
  const PATH_UUID_RE = /\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
  const EXCLUDED_CHAIN_RE = /(?:inline-edit|inline-chat|quick-input-widget|xterm|monaco-editor\b[^"]*inline)/i;
  const HOST_ID = 'tl-inline-composer-host';
  const SCRIPT_VERSION = '2026-12-01-11';
  const PREHIDE_FLAG_KEY = 'tl:ov_prehide';
  const PREHIDE_FAILSAFE_MS = 1600;
  const HOME_WELCOME_RE = '[data-testid="home-greeting"], .agy-home, .home-greeting-mark, .home-greeting-title';
  const HOME_ACTIVE_MSG_RE =
    '[data-message-id], [data-testid*="conversation-turn" i], [data-testid*="user-message" i], [data-testid*="assistant-message" i]';
  const CALL_TIMEOUT_MS = 3500;

  const I18N = {
    'zh-CN': {
      usagePrefix: '累计',
      dailyPrefix: '今日',
      quotaPrefix: '配额',
      rateUnit: 'tok/s',
      win5h: '5h',
      winWeekly: '周',
      popCtx: '上下文窗口',
      popRate: '最新速率',
      popTtft: 'TTFT (最新/均)',
      popCache: '缓存命中 (累计/本轮)',
      popSubagents: '子代理消耗',
      popSessionTotal: '会话累计总计',
      popDailyTotal: '今日全量总计',
      popQuota: '配额组',
      popQuota5h: '5小时限额',
      popQuotaWeekly: '每周限额',
      popQuotaFull: '满额待激活',
      popResetIn: '后重置',
      btnCompact: '填入 /compact',
      btnOpenPanel: '打开 Token Lens',
      statusRunning: '生成中',
      statusRpc: 'RPC',
      statusTranscript: '离线',
      emptyConvHint: '当前为新对话，发送首条消息后展示上下文与速率',
    },
    en: {
      usagePrefix: 'Tot',
      dailyPrefix: 'Today',
      quotaPrefix: 'Quota',
      rateUnit: 'tok/s',
      win5h: '5h',
      winWeekly: 'wk',
      popCtx: 'Context Window',
      popRate: 'Latest Rate',
      popTtft: 'TTFT (Last/Avg)',
      popCache: 'Cache Hit (All/Last)',
      popSubagents: 'Subagents',
      popSessionTotal: 'Session Total',
      popDailyTotal: 'Today Total',
      popQuota: 'Quota Group',
      popQuota5h: '5h Limit',
      popQuotaWeekly: 'Weekly Limit',
      popQuotaFull: 'Full · idle',
      popResetIn: 'to reset',
      btnCompact: 'Insert /compact',
      btnOpenPanel: 'Open Token Lens',
      statusRunning: 'Running',
      statusRpc: 'RPC',
      statusTranscript: 'Offline',
      emptyConvHint: 'New chat · context & speed appear after first turn',
    },
  };

  function cleanModelText(raw) {
    if (typeof raw !== 'string') return '';
    return raw.replace(/\s+/g, ' ').trim().replace(/[▾⌄▼▲▴]+$/g, '').trim();
  }

  function extractCascadeIdFromLocation(loc) {
    if (!loc) return null;
    const fromPath = String(loc.pathname || '').match(PATH_UUID_RE);
    if (fromPath) return fromPath[1];
    const fromHash = String(loc.hash || '').match(PATH_UUID_RE);
    if (fromHash) return fromHash[1];
    try {
      const params = new URLSearchParams(String(loc.search || ''));
      const cand = params.get('conversationId') || params.get('cascadeId') || '';
      const m = cand.match(UUID_RE);
      if (m) return m[0];
    } catch {
      // 忽略异常 query 字符串
    }
    return null;
  }

  function isExcludedSelectorChain(tokens = []) {
    if (!Array.isArray(tokens)) return false;
    return tokens.some((item) => EXCLUDED_CHAIN_RE.test(String(item || '')));
  }

  function computeCollapseFlags(width, inlinePrefs = {}) {
    const enabledRate = inlinePrefs.showRate !== false;
    const enabledUsage = inlinePrefs.showUsage !== false;
    const enabledContext = inlinePrefs.showContext !== false;
    const enabledQuota = inlinePrefs.showQuota !== false;

    const w = typeof width === 'number' && Number.isFinite(width) && width > 0 ? width : 720;
    // 优先级：上下文 > 配额 > 会话/今日用量 > 生成速率
    const hideRate = w < 480;
    const hideUsage = w < 390;
    const compactQuota = w < 330;

    return {
      rate: enabledRate && !hideRate,
      usage: enabledUsage && !hideUsage,
      context: enabledContext,
      quota: enabledQuota,
      compactQuota,
    };
  }

  function fillComposerText(inputEl, text, opts = {}) {
    if (!inputEl) return false;
    try {
      if (typeof inputEl.focus === 'function') inputEl.focus();
      const tag = String(inputEl.tagName || '').toUpperCase();
      if (tag === 'TEXTAREA' || tag === 'INPUT') {
        const proto =
          typeof root.HTMLTextAreaElement !== 'undefined' && tag === 'TEXTAREA'
            ? root.HTMLTextAreaElement.prototype
            : typeof root.HTMLInputElement !== 'undefined' && tag === 'INPUT'
              ? root.HTMLInputElement.prototype
              : null;
        const setter = proto ? Object.getOwnPropertyDescriptor(proto, 'value')?.set : null;
        if (setter) setter.call(inputEl, text);
        else inputEl.value = text;
        if (typeof inputEl.setSelectionRange === 'function') {
          inputEl.setSelectionRange(text.length, text.length);
        }
      } else {
        inputEl.textContent = text;
      }

      const evt = opts.createInputEvent
        ? opts.createInputEvent('input')
        : typeof root.Event === 'function'
          ? new root.Event('input', { bubbles: true })
          : { type: 'input' };
      if (typeof inputEl.dispatchEvent === 'function') {
        inputEl.dispatchEvent(evt);
      }
      return true;
    } catch {
      return false;
    }
  }

  function formatCountdown(resetTimeIso, resetsInSecFallback) {
    let sec = null;
    if (typeof resetTimeIso === 'string' && resetTimeIso) {
      const ms = Date.parse(resetTimeIso);
      if (Number.isFinite(ms)) sec = Math.max(0, Math.floor((ms - Date.now()) / 1000));
    }
    if (sec === null && typeof resetsInSecFallback === 'number' && Number.isFinite(resetsInSecFallback)) {
      sec = Math.max(0, Math.floor(resetsInSecFallback));
    }
    if (sec === null) return '';
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${m}m`;
    const s = sec % 60;
    return m > 0 ? `${m}m ${s}s` : `${s}s`;
  }

  function detectTheme(doc, win, hostTheme) {
    try {
      const targets = [doc.body, doc.documentElement].filter(Boolean);
      for (const el of targets) {
        const cls = String(el.className || '');
        if (/\b(?:vs-dark|hc-black|theme-dark|dark)\b/i.test(cls)) return 'dark';
        if (/\b(?:vs|theme-light|light)\b/i.test(cls) && !/dark/i.test(cls)) return 'light';
        const bg = win.getComputedStyle?.(el)?.backgroundColor || '';
        const rgb = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/i);
        if (rgb) {
          const alpha = rgb[4] !== undefined ? Number(rgb[4]) : 1;
          if (alpha > 0.1) {
            const lum = (0.2126 * Number(rgb[1]) + 0.7152 * Number(rgb[2]) + 0.0722 * Number(rgb[3])) / 255;
            return lum < 0.45 ? 'dark' : 'light';
          }
        }
      }
    } catch {
      // 忽略样式采样异常
    }
    if (hostTheme?.mode === 'dark' || hostTheme?.mode === 'light') return hostTheme.mode;
    return win.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 'dark' : 'light';
  }

  function hasExcludedAncestor(el) {
    let cur = el;
    let depth = 0;
    while (cur && depth < 10) {
      const cls = typeof cur.className === 'string' ? cur.className : '';
      const testId = cur.getAttribute?.('data-testid') || '';
      if (isExcludedSelectorChain([cls, testId])) return true;
      cur = cur.parentElement;
      depth++;
    }
    return false;
  }

  function findSendButton(container) {
    if (!container?.querySelector) return null;
    const selectors = [
      '[data-testid="input-send-button"]',
      '[data-testid="send-button"]',
      '[data-testid*="send" i]',
      '[data-testid*="submit" i]',
      'button[aria-label*="Send" i]',
      'button[aria-label*="Submit" i]',
      'button[aria-label*="发送"]',
      'button[aria-label*="提交"]',
      'button[title*="Send" i]',
      'button[title*="发送"]',
      'button[type="submit"]',
    ];
    for (const sel of selectors) {
      const btn = container.querySelector(sel);
      if (btn) return btn;
    }
    return null;
  }

  function isVoiceButton(el) {
    if (!el || el.tagName !== 'BUTTON') return false;
    const probe = [
      el.getAttribute?.('data-testid') || '',
      el.getAttribute?.('aria-label') || '',
      el.getAttribute?.('title') || '',
    ].join(' ');
    return /(?:mic|voice|audio|record|dictat|语音|麦克风|话筒)/i.test(probe);
  }

  function resolveInsertBeforeNode(toolbar, sendBtn) {
    if (!toolbar) return null;
    if (sendBtn) {
      let anchor = sendBtn;
      while (anchor && anchor.parentElement !== toolbar) {
        anchor = anchor.parentElement;
      }
      if (anchor && anchor.parentElement === toolbar) {
        while (anchor.previousElementSibling && isVoiceButton(anchor.previousElementSibling)) {
          anchor = anchor.previousElementSibling;
        }
        return anchor;
      }
    }

    const children = toolbar.children || [];
    if (children.length >= 2) {
      let anchor = children[children.length - 1];
      const hasActionBtn =
        anchor &&
        (anchor.tagName === 'BUTTON' ||
          anchor.getAttribute?.('role') === 'button' ||
          Boolean(anchor.querySelector?.('button, [role="button"]'))) &&
        !anchor.querySelector?.('[data-testid="model-selector-trigger"]');
      if (hasActionBtn) {
        while (anchor.previousElementSibling && isVoiceButton(anchor.previousElementSibling)) {
          anchor = anchor.previousElementSibling;
        }
        return anchor;
      }
    }
    return null;
  }

  function findComposerMountPoint(doc) {
    if (!doc?.querySelectorAll) return null;
    const candidates = [];
    for (const sel of ['.agy-composer-footer', '[data-testid="input-box-bottom-toolbar"]']) {
      for (const el of doc.querySelectorAll(sel)) candidates.push(el);
    }
    for (const trigger of doc.querySelectorAll('[data-testid="model-selector-trigger"]')) {
      let cur = trigger.parentElement;
      for (let i = 0; i < 3 && cur; i++) {
        candidates.push(cur);
        cur = cur.parentElement;
      }
    }

    const seen = new Set();
    for (const toolbar of candidates) {
      if (!toolbar || seen.has(toolbar)) continue;
      seen.add(toolbar);
      if (hasExcludedAncestor(toolbar)) continue;
      if (toolbar.offsetParent === null && toolbar.getClientRects?.().length === 0) continue;

      let composerRoot = toolbar;
      let verified = false;
      for (let d = 0; d < 5 && composerRoot; d++) {
        const hasModel = Boolean(composerRoot.querySelector?.('[data-testid="model-selector-trigger"]'));
        const hasSend = Boolean(findSendButton(composerRoot));
        const hasInput = Boolean(composerRoot.querySelector?.('textarea, [contenteditable="true"], [role="textbox"]'));
        if ((hasModel && hasInput) || (hasSend && hasInput) || (hasModel && hasSend)) {
          verified = true;
          break;
        }
        composerRoot = composerRoot.parentElement;
      }
      if (!verified) continue;

      const sendBtn = findSendButton(toolbar);
      const insertBeforeNode = resolveInsertBeforeNode(toolbar, sendBtn);
      return { toolbar, composerRoot, insertBeforeNode };
    }
    return null;
  }

  function extractCascadeIdFromDom(_doc, loc, composerRoot) {
    let cur = composerRoot;
    for (let i = 0; i < 8 && cur; i++) {
      const id = cur.getAttribute?.('data-cascade-id');
      if (id && UUID_RE.test(id)) return id.match(UUID_RE)[0];
      cur = cur.parentElement;
    }
    return extractCascadeIdFromLocation(loc);
  }

  function extractComposerModel(composerRoot) {
    const trigger = composerRoot?.querySelector?.('[data-testid="model-selector-trigger"]');
    if (!trigger) return null;
    const text = cleanModelText(trigger.textContent || '');
    return text || null;
  }

  function findHostAuxPaneTrigger(doc) {
    if (!doc?.querySelectorAll) return null;
    const selectors = [
      '[data-testid*="token-lens" i]',
      'button[aria-label*="Token Lens" i]',
      'button[title*="Token Lens" i]',
      '[data-sidecar-id="token-lens"]',
    ];
    for (const sel of selectors) {
      for (const el of doc.querySelectorAll(sel)) {
        if (el && el.offsetParent !== null) return el;
      }
    }
    return null;
  }

  function createSvgRing(pct, level) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = root.document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 18 18');
    svg.setAttribute('class', 'ring');
    svg.setAttribute('aria-hidden', 'true');

    const r = 6.5;
    const c = 2 * Math.PI * r;
    const clamped = typeof pct === 'number' && Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;

    const track = root.document.createElementNS(ns, 'circle');
    track.setAttribute('cx', '9');
    track.setAttribute('cy', '9');
    track.setAttribute('r', String(r));
    track.setAttribute('class', 'ring-track');

    const fill = root.document.createElementNS(ns, 'circle');
    fill.setAttribute('cx', '9');
    fill.setAttribute('cy', '9');
    fill.setAttribute('r', String(r));
    fill.setAttribute('class', `ring-fill is-${level || 'normal'}`);
    fill.setAttribute('stroke-dasharray', `${c.toFixed(2)} ${c.toFixed(2)}`);
    fill.setAttribute('stroke-dashoffset', (c * (1 - clamped / 100)).toFixed(2));
    fill.setAttribute('transform', 'rotate(-90 9 9)');

    svg.append(track, fill);
    return svg;
  }

  const SHADOW_CSS = `
    :host {
      display: inline-flex;
      align-items: center;
      position: relative;
      flex: 0 0 auto;
      margin-left: auto;
      margin-right: 6px;
      font-family: Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      z-index: 20;
    }
    .tl-root {
      --tl-pop-bg: #ffffff;
      --tl-fg: rgba(51, 65, 85, 0.86);
      --tl-fg-strong: #0f172a;
      --tl-muted: rgba(71, 85, 105, 0.66);
      --tl-dot: rgba(71, 85, 105, 0.36);
      --tl-hover: rgba(15, 23, 42, 0.055);
      --tl-border: rgba(15, 23, 42, 0.14);
      --tl-soft: rgba(15, 23, 42, 0.045);
      --tl-track: rgba(148, 163, 184, 0.28);
      --tl-accent: #2563eb;
      --tl-ok: #2563eb;
      --tl-warn: #d97706;
      --tl-crit: #dc2626;
      --tl-shadow: 0 12px 30px rgba(15, 23, 42, 0.14);
      position: relative;
      display: inline-flex;
      align-items: center;
      color: var(--tl-fg);
    }
    .tl-root[data-theme="dark"] {
      --tl-pop-bg: #141720;
      --tl-fg: rgba(218, 226, 240, 0.78);
      --tl-fg-strong: #eef1f7;
      --tl-muted: rgba(148, 160, 182, 0.64);
      --tl-dot: rgba(148, 160, 182, 0.34);
      --tl-hover: rgba(255, 255, 255, 0.06);
      --tl-border: rgba(148, 163, 184, 0.2);
      --tl-soft: rgba(255, 255, 255, 0.06);
      --tl-track: rgba(148, 163, 184, 0.26);
      --tl-accent: #3186ff;
      --tl-ok: #3186ff;
      --tl-warn: #f59e0b;
      --tl-crit: #f87171;
      --tl-shadow: 0 16px 38px rgba(0, 0, 0, 0.45);
    }
    .tl-pill {
      display: inline-flex;
      align-items: center;
      gap: 0;
      height: 24px;
      padding: 0 6px;
      border-radius: 6px;
      border: 0;
      background: transparent;
      color: var(--tl-fg);
      font-size: 11px;
      line-height: 16px;
      font-variant-numeric: tabular-nums;
      cursor: pointer;
      user-select: none;
      white-space: nowrap;
      transition: background 0.15s ease, color 0.15s ease;
    }
    .tl-pill:hover, .tl-pill.is-open {
      background: var(--tl-hover);
      color: var(--tl-fg-strong);
    }
    .tl-seg {
      display: inline-flex;
      align-items: center;
      gap: 3.5px;
    }
    .tl-dim {
      color: var(--tl-muted);
      font-weight: 400;
    }
    .tl-num {
      font-weight: 550;
      color: inherit;
    }
    .tl-dot {
      margin: 0 5px;
      color: var(--tl-dot);
      font-weight: 600;
      pointer-events: none;
    }
    .tl-dot-sm {
      margin: 0 2px;
      color: var(--tl-dot);
    }
    .tl-muted {
      color: var(--tl-muted);
    }
    .is-warn { color: var(--tl-warn); font-weight: 600; }
    .is-critical { color: var(--tl-crit); font-weight: 650; }
    .ring { width: 12px; height: 12px; flex-shrink: 0; }
    .ring-track { fill: none; stroke: var(--tl-track); stroke-width: 2.1; }
    .ring-fill { fill: none; stroke-width: 2.1; stroke-linecap: round; transition: stroke-dashoffset 0.25s ease; }
    .ring-fill.is-normal { stroke: var(--tl-ok); }
    .ring-fill.is-warn { stroke: var(--tl-warn); }
    .ring-fill.is-critical { stroke: var(--tl-crit); }
    .tl-popover {
      position: absolute;
      bottom: calc(100% + 8px);
      right: 0;
      width: 292px;
      max-width: calc(100vw - 24px);
      padding: 10px 12px;
      border-radius: 10px;
      border: 1px solid var(--tl-border);
      background: var(--tl-pop-bg);
      color: var(--tl-fg);
      box-shadow: var(--tl-shadow);
      display: flex;
      flex-direction: column;
      gap: 8px;
      font-size: 11.5px;
      font-variant-numeric: tabular-nums;
    }
    .tl-popover.hidden { display: none; }
    .tl-pop-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .tl-pop-model {
      font-weight: 650;
      font-size: 12px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .tl-tag {
      font-size: 10px;
      padding: 1px 6px;
      border-radius: 999px;
      background: var(--tl-soft);
      border: 1px solid var(--tl-border);
      color: var(--tl-muted);
      flex-shrink: 0;
    }
    .tl-tag.is-running {
      color: var(--tl-ok);
      border-color: color-mix(in srgb, var(--tl-ok) 45%, transparent);
    }
    .tl-box {
      padding: 7px 8px;
      border-radius: 7px;
      background: var(--tl-soft);
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .tl-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
    }
    .tl-bar {
      height: 4px;
      border-radius: 999px;
      background: var(--tl-border);
      overflow: hidden;
    }
    .tl-bar-fill {
      height: 100%;
      border-radius: 999px;
      background: var(--tl-ok);
    }
    .tl-bar-fill.is-warn { background: var(--tl-warn); }
    .tl-bar-fill.is-critical { background: var(--tl-crit); }
    .tl-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px;
    }
    .tl-kv {
      padding: 5px 7px;
      border-radius: 6px;
      background: var(--tl-soft);
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .tl-k { font-size: 10px; color: var(--tl-muted); }
    .tl-v { font-size: 11.5px; font-weight: 600; }
    .tl-actions {
      display: flex;
      gap: 6px;
      justify-content: flex-end;
      padding-top: 2px;
    }
    .tl-btn {
      height: 24px;
      padding: 0 9px;
      border-radius: 6px;
      border: 1px solid var(--tl-border);
      background: var(--tl-soft);
      color: var(--tl-fg);
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }
    .tl-btn:hover { border-color: var(--tl-accent); }
    .tl-btn-compact {
      border-color: color-mix(in srgb, var(--tl-warn) 55%, transparent);
      color: var(--tl-warn);
      background: color-mix(in srgb, var(--tl-warn) 12%, transparent);
    }
    .tl-btn-compact.is-critical {
      border-color: color-mix(in srgb, var(--tl-crit) 60%, transparent);
      color: var(--tl-crit);
      background: color-mix(in srgb, var(--tl-crit) 14%, transparent);
    }
  `;

  function createBridgeCaller(win) {
    const pending = new Map();
    let seq = 1;

    win.__tokenLensResolve = (reqId, payload) => {
      const entry = pending.get(reqId);
      if (!entry) return;
      pending.delete(reqId);
      win.clearTimeout(entry.timer);
      entry.resolve(payload);
    };

    return {
      call(payload) {
        if (typeof win.__tokenLensCall !== 'function') {
          return Promise.reject(new Error('bridge_unavailable'));
        }
        const reqId = `tl_${seq++}_${Date.now().toString(36)}`;
        return new Promise((resolve, reject) => {
          const timer = win.setTimeout(() => {
            pending.delete(reqId);
            reject(new Error('bridge_timeout'));
          }, CALL_TIMEOUT_MS);
          pending.set(reqId, { resolve, reject, timer });
          try {
            win.__tokenLensCall(JSON.stringify({ reqId, ...payload }));
          } catch (err) {
            win.clearTimeout(timer);
            pending.delete(reqId);
            reject(err);
          }
        });
      },
      dispose() {
        for (const entry of pending.values()) {
          win.clearTimeout(entry.timer);
          entry.reject(new Error('bridge_disposed'));
        }
        pending.clear();
      },
    };
  }

  function mountRuntime(win) {
    if (win.__tokenLensInlineInstalled === SCRIPT_VERSION) return;
    if (win.__tokenLensInlineInstalled) {
      try {
        win.__tokenLensInlineDestroy?.();
      } catch {
        // 忽略旧版实例清理异常
      }
    }
    win.__tokenLensInlineInstalled = SCRIPT_VERSION;

    const doc = win.document;
    const bridge = createBridgeCaller(win);
    let hostEl = null;
    let shadowRoot = null;
    let rootWrap = null;
    let pillEl = null;
    let popEl = null;
    let composerRootEl = null;
    let toolbarEl = null;
    let toolbarWidth = 720;
    let resizeObs = null;
    let mutationObs = null;
    let pollTimer = null;
    let countdownTimer = null;
    let hoverOpenTimer = null;
    let hoverCloseTimer = null;
    let mutationDebounceTimer = null;
    let countdownTargets = [];
    let pinned = false;
    let hoverOpen = false;
    let failCount = 0;
    let lastState = null;
    let lastEmptyOverviewState = null;
    let lastPrefs = null;
    let lastCascadeId = null;
    let lastComposerModel = null;
    let prehideFailsafeTimer = null;
    let fetching = false;
    let repullRequested = false;
    let disposed = false;

    const readPrehideFlag = () => {
      try {
        return win.sessionStorage?.getItem?.(PREHIDE_FLAG_KEY) ?? null;
      } catch {
        return null;
      }
    };

    const writePrehideFlag = (enabled) => {
      try {
        win.sessionStorage?.setItem?.(PREHIDE_FLAG_KEY, enabled ? '1' : '0');
      } catch {
        // 忽略受限存储上下文
      }
    };

    const armPrehide = (active) => {
      win.clearTimeout(prehideFailsafeTimer);
      if (active) {
        root.__tokenLensOverview?.setPrehide?.(doc, true);
        prehideFailsafeTimer = win.setTimeout(() => {
          root.__tokenLensOverview?.setPrehide?.(doc, false);
        }, PREHIDE_FAILSAFE_MS);
      } else {
        root.__tokenLensOverview?.setPrehide?.(doc, false);
      }
    };

    const overviewCtrl =
      root.__tokenLensOverview?.createOverviewController?.({
        doc,
        win,
        detectTheme,
        formatCountdown,
        findHostAuxPaneTrigger,
        onQueryChange: () => {
          if (fetching) {
            repullRequested = true;
            return;
          }
          void pullOnce();
        },
      }) || null;

    const receiptCtrl =
      root.__tokenLensTurnReceipt?.createTurnReceiptController?.({
        doc,
        win,
        detectTheme,
      }) || null;

    if (readPrehideFlag() !== '0') {
      armPrehide(true);
    }

    function clearHoverTimers() {
      win.clearTimeout(hoverOpenTimer);
      win.clearTimeout(hoverCloseTimer);
    }

    function updatePopoverCountdowns() {
      for (const item of countdownTargets) {
        const b = item.bucket;
        const dict = item.dict;
        const pctText = b.remainingPct !== null ? `${b.remainingPct.toFixed(1)}%` : '—';
        const cd = b.isIdleFull ? dict.popQuotaFull : formatCountdown(b.resetTime, b.resetsInSec);
        item.span.textContent = cd ? `${pctText} · ${cd}${b.isIdleFull ? '' : ` ${dict.popResetIn}`}` : pctText;
      }
    }

    function syncPopoverVisibility() {
      if (!popEl || !pillEl) return;
      const open = pinned || hoverOpen;
      popEl.classList.toggle('hidden', !open);
      pillEl.classList.toggle('is-open', open);
      if (open) {
        renderPopover();
        if (!countdownTimer) {
          countdownTimer = win.setInterval(() => {
            if (pinned || hoverOpen) updatePopoverCountdowns();
          }, 1000);
        }
      } else if (countdownTimer) {
        win.clearInterval(countdownTimer);
        countdownTimer = null;
        countdownTargets = [];
      }
    }

    function closePopover() {
      pinned = false;
      hoverOpen = false;
      syncPopoverVisibility();
    }

    function ensureShadowMounted() {
      if (hostEl && doc.contains(hostEl) && toolbarEl && doc.contains(toolbarEl)) {
        return true;
      }
      const mount = findComposerMountPoint(doc);
      if (!mount) return false;

      toolbarEl = mount.toolbar;
      composerRootEl = mount.composerRoot;

      if (!hostEl) {
        hostEl = doc.createElement('div');
        hostEl.id = HOST_ID;
        hostEl.setAttribute('data-ag-no-i18n', 'true');
        hostEl.setAttribute('translate', 'no');
        shadowRoot = hostEl.attachShadow({ mode: 'open' });

        const style = doc.createElement('style');
        style.textContent = SHADOW_CSS;

        rootWrap = doc.createElement('div');
        rootWrap.className = 'tl-root';

        pillEl = doc.createElement('div');
        pillEl.className = 'tl-pill';
        pillEl.setAttribute('role', 'button');
        pillEl.setAttribute('tabindex', '0');

        popEl = doc.createElement('div');
        popEl.className = 'tl-popover hidden';

        rootWrap.append(pillEl, popEl);
        shadowRoot.append(style, rootWrap);

        pillEl.addEventListener('click', (e) => {
          e.stopPropagation();
          clearHoverTimers();
          pinned = !pinned;
          if (!pinned) hoverOpen = false;
          syncPopoverVisibility();
        });
        pillEl.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            pillEl.click();
          }
        });
        rootWrap.addEventListener('mouseenter', () => {
          win.clearTimeout(hoverCloseTimer);
          if (!pinned && !hoverOpen) {
            hoverOpenTimer = win.setTimeout(() => {
              hoverOpen = true;
              syncPopoverVisibility();
            }, 180);
          }
        });
        rootWrap.addEventListener('mouseleave', () => {
          win.clearTimeout(hoverOpenTimer);
          if (!pinned && hoverOpen) {
            hoverCloseTimer = win.setTimeout(() => {
              hoverOpen = false;
              syncPopoverVisibility();
            }, 220);
          }
        });
      }

      if (mount.insertBeforeNode && mount.insertBeforeNode.parentElement === toolbarEl) {
        toolbarEl.insertBefore(hostEl, mount.insertBeforeNode);
      } else {
        toolbarEl.appendChild(hostEl);
      }

      if (typeof win.ResizeObserver === 'function') {
        resizeObs?.disconnect();
        resizeObs = new win.ResizeObserver((entries) => {
          const w = entries?.[0]?.contentRect?.width || toolbarEl?.clientWidth || 720;
          toolbarWidth = w;
          renderAll();
        });
        resizeObs.observe(toolbarEl);
      } else {
        toolbarWidth = toolbarEl.clientWidth || 720;
      }

      return true;
    }

    function el(tag, className, text) {
      const node = doc.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined && text !== null) node.textContent = String(text);
      return node;
    }

    function renderAll() {
      if (!hostEl || !rootWrap || !pillEl) return;
      const prefs = lastPrefs || lastState?.preferences;
      if (prefs?.inlineStatus?.enabled === false) {
        hostEl.style.display = 'none';
        closePopover();
        overviewCtrl?.destroy();
        receiptCtrl?.clearAll();
        resizeObs?.disconnect();
        win.clearTimeout(pollTimer);
        return;
      }
      if (!prefs?.inlineStatus?.enabled || failCount >= 2 || !lastState?.ok) {
        hostEl.style.display = 'none';
        closePopover();
        overviewCtrl?.destroy();
        receiptCtrl?.clearAll();
        return;
      }

      const lang = prefs.lang === 'en' ? 'en' : 'zh-CN';
      const dict = I18N[lang] || I18N['zh-CN'];
      const theme = detectTheme(doc, win, lastState.hostTheme);
      rootWrap.setAttribute('data-theme', theme);

      const flags = computeCollapseFlags(toolbarWidth, prefs.inlineStatus);
      const m = lastState.hasConversation ? lastState.metrics : null;
      const u = lastState.usage || null;
      const q = lastState.quota;
      const segments = [];

      if (m && flags.rate && m.latestRate !== null) {
        const prefix = m.isEstimatedRate ? '~' : '';
        const seg = el('span', 'tl-seg');
        seg.append(
          el('span', 'tl-num', `${prefix}${m.latestRate.toFixed(1)}`),
          el('span', 'tl-dim', dict.rateUnit),
        );
        segments.push(seg);
      }
      if (flags.usage) {
        const sessionText = m?.sessionText || null;
        const dailyText = u?.dailyText || null;
        if (sessionText && dailyText) {
          const seg = el('span', 'tl-seg');
          seg.append(
            el('span', 'tl-dim', dict.usagePrefix),
            el('span', 'tl-num', sessionText),
            el('span', 'tl-dot-sm', '/'),
            el('span', 'tl-num', dailyText),
          );
          segments.push(seg);
        } else if (dailyText) {
          const seg = el('span', 'tl-seg');
          seg.append(el('span', 'tl-dim', dict.dailyPrefix), el('span', 'tl-num', dailyText));
          segments.push(seg);
        } else if (sessionText) {
          const seg = el('span', 'tl-seg');
          seg.append(el('span', 'tl-dim', dict.usagePrefix), el('span', 'tl-num', sessionText));
          segments.push(seg);
        }
      }
      if (m && flags.context && m.usedPercent !== null) {
        const seg = el('span', 'tl-seg');
        seg.appendChild(createSvgRing(m.usedPercent, m.alertLevel));
        const pctCls = m.alertLevel !== 'normal' ? `tl-num is-${m.alertLevel}` : 'tl-num';
        seg.appendChild(el('span', pctCls, `${Math.round(m.usedPercent)}%`));
        segments.push(seg);
      }
      if (flags.quota && q?.available && Array.isArray(q.buckets) && q.buckets.length > 0) {
        const seg = el('span', 'tl-seg');
        const fmtPctStr = (b) => (b.remainingPct !== null ? `${Math.round(b.remainingPct)}%` : '--');
        const lblOf = (b) => (b.window === '5h' ? dict.win5h : b.window === 'weekly' ? dict.winWeekly : b.displayName);

        if (q.buckets.length >= 2 && !flags.compactQuota) {
          const b0 = q.buckets[0];
          const b1 = q.buckets[1];
          const cls0 = b0.alertLevel !== 'normal' ? `tl-num is-${b0.alertLevel}` : 'tl-num';
          const cls1 = b1.alertLevel !== 'normal' ? `tl-num is-${b1.alertLevel}` : 'tl-num';
          seg.title = `${lblOf(b0)} ${fmtPctStr(b0)} · ${lblOf(b1)} ${fmtPctStr(b1)}`;
          seg.append(
            el('span', 'tl-dim', dict.quotaPrefix),
            el('span', cls0, fmtPctStr(b0)),
            el('span', 'tl-dot-sm', '/'),
            el('span', cls1, fmtPctStr(b1)),
          );
        } else {
          // 极窄或单桶场景优先展示余量最低的桶
          const picked = q.buckets.reduce((best, cur) => {
            const br = best.remainingPct ?? 100;
            const cr = cur.remainingPct ?? 100;
            return cr < br ? cur : best;
          }, q.buckets[0]);
          const cls = picked.alertLevel !== 'normal' ? `tl-num is-${picked.alertLevel}` : 'tl-num';
          seg.append(el('span', 'tl-dim', lblOf(picked)), el('span', cls, fmtPctStr(picked)));
        }
        segments.push(seg);
      }

      if (segments.length === 0) {
        hostEl.style.display = 'none';
      } else {
        hostEl.style.display = 'inline-flex';
        pillEl.replaceChildren();
        segments.forEach((seg, idx) => {
          if (idx > 0) pillEl.appendChild(el('span', 'tl-dot', '·'));
          pillEl.appendChild(seg);
        });
      }

      const ovWanted = prefs?.inlineStatus?.enabled !== false && prefs?.inlineStatus?.showEmptyOverview !== false;
      if (prefs) writePrehideFlag(ovWanted);

      if (lastState?.ok && !lastState.hasConversation && lastState.overview) {
        lastEmptyOverviewState = lastState;
      }

      if (!ovWanted || lastState?.hasConversation || failCount >= 2) {
        armPrehide(false);
      }

      overviewCtrl?.sync({
        state: lastState,
        prefs,
        failCount,
        composerRoot: composerRootEl,
      });

      receiptCtrl?.sync({
        state: lastState,
        prefs,
        failCount,
        composerRoot: composerRootEl,
      });

      if (pinned || hoverOpen) {
        renderPopover();
      }
    }

    function renderPopover() {
      if (!popEl || !lastState) return;
      const prefs = lastPrefs || lastState.preferences || {};
      const lang = prefs.lang === 'en' ? 'en' : 'zh-CN';
      const dict = I18N[lang] || I18N['zh-CN'];
      const m = lastState.hasConversation ? lastState.metrics : null;
      const u = lastState.usage || null;
      const q = lastState.quota;

      popEl.replaceChildren();
      countdownTargets = [];

      const head = el('div', 'tl-pop-head');
      const modelName = m?.model || lastState.composerModel || q?.activeGroupName || 'Token Lens';
      head.appendChild(el('span', 'tl-pop-model', modelName));
      const statusText = m?.isRunning ? dict.statusRunning : m?.source === 'transcript' ? dict.statusTranscript : dict.statusRpc;
      head.appendChild(el('span', `tl-tag ${m?.isRunning ? 'is-running' : ''}`, statusText));
      popEl.appendChild(head);

      const addKvTo = (gridEl, k, v, titleText = '') => {
        const box = el('div', 'tl-kv');
        const valNode = el('span', 'tl-v', v);
        if (titleText) valNode.title = titleText;
        box.append(el('span', 'tl-k', k), valNode);
        gridEl.appendChild(box);
      };

      if (m) {
        const ctxBox = el('div', 'tl-box');
        const ctxRow = el('div', 'tl-row');
        ctxRow.appendChild(el('span', 'tl-muted', dict.popCtx));
        const pctStr = m.usedPercent !== null ? ` (${m.usedPercent.toFixed(1)}%)` : '';
        const valCls = m.alertLevel !== 'normal' ? `is-${m.alertLevel}` : '';
        const ctxValSpan = el('span', valCls, `${m.usedText} / ${m.maxText}${pctStr}`);
        const exactParts = [m.usedExactTitle, m.maxExactTitle].filter(Boolean);
        if (exactParts.length > 0) ctxValSpan.title = exactParts.join(' / ');
        ctxRow.appendChild(ctxValSpan);
        const bar = el('div', 'tl-bar');
        const fill = el('div', `tl-bar-fill is-${m.alertLevel || 'normal'}`);
        fill.style.width = `${Math.max(0, Math.min(100, m.usedPercent || 0))}%`;
        bar.appendChild(fill);
        ctxBox.append(ctxRow, bar);
        popEl.appendChild(ctxBox);

        const grid = el('div', 'tl-grid');
        addKvTo(grid, dict.popRate, m.latestRate !== null ? `${m.isEstimatedRate ? '~' : ''}${m.latestRate.toFixed(1)} ${dict.rateUnit}` : '—');
        const ttftLast = m.latestTtftSec !== null ? `${m.latestTtftSec.toFixed(2)}s` : '—';
        const ttftAvg = m.avgTtftSec !== null ? `${m.avgTtftSec.toFixed(2)}s` : '—';
        addKvTo(grid, dict.popTtft, `${ttftLast} / ${ttftAvg}`);
        const cAll = m.cacheHitRate !== null ? `${(m.cacheHitRate * 100).toFixed(1)}%` : '—';
        const cLast = m.latestCacheHitRate !== null ? `${(m.latestCacheHitRate * 100).toFixed(1)}%` : '—';
        addKvTo(grid, dict.popCache, `${cAll} / ${cLast}`);
        addKvTo(grid, `${dict.popSubagents} (${m.subagentCount})`, m.subagentsText || '0', m.subagentsTitle || '');
        addKvTo(grid, dict.popSessionTotal, m.sessionText || '—', m.sessionTitle || '');
        addKvTo(grid, dict.popDailyTotal, u?.dailyText || '—', u?.dailyTitle || '');
        popEl.appendChild(grid);
      } else {
        popEl.appendChild(el('div', 'tl-box tl-muted', dict.emptyConvHint));
        if (u?.dailyText) {
          const grid = el('div', 'tl-grid');
          addKvTo(grid, dict.popDailyTotal, u.dailyText, u.dailyTitle || '');
          popEl.appendChild(grid);
        }
      }

      if (q?.available && Array.isArray(q.buckets) && q.buckets.length > 0) {
        const qBox = el('div', 'tl-box');
        const qHead = el('div', 'tl-row');
        qHead.append(el('span', 'tl-muted', `${dict.popQuota}: ${q.activeGroupName || ''}`));
        qBox.appendChild(qHead);

        for (const b of q.buckets) {
          const row = el('div', 'tl-row');
          const bName = b.window === '5h' ? dict.popQuota5h : b.window === 'weekly' ? dict.popQuotaWeekly : b.displayName;
          const leftSpan = el('span', '', bName);
          const pctText = b.remainingPct !== null ? `${b.remainingPct.toFixed(1)}%` : '—';
          const cd = b.isIdleFull ? dict.popQuotaFull : formatCountdown(b.resetTime, b.resetsInSec);
          const rightText = cd ? `${pctText} · ${cd}${b.isIdleFull ? '' : ` ${dict.popResetIn}`}` : pctText;
          const rightSpan = el('span', b.alertLevel !== 'normal' ? `is-${b.alertLevel}` : '', rightText);
          countdownTargets.push({ span: rightSpan, bucket: b, dict });
          row.append(leftSpan, rightSpan);

          const bar = el('div', 'tl-bar');
          const fill = el('div', `tl-bar-fill is-${b.alertLevel || 'normal'}`);
          fill.style.width = `${Math.max(0, Math.min(100, b.remainingPct ?? 0))}%`;
          bar.appendChild(fill);
          qBox.append(row, bar);
        }
        popEl.appendChild(qBox);
      }

      const warnAt = Number.isFinite(Number(prefs.warnAt)) ? Number(prefs.warnAt) : 70;
      const showCompact = Boolean(m && m.usedPercent !== null && m.usedPercent >= warnAt);
      const hostTrigger = findHostAuxPaneTrigger(doc);

      if (showCompact || hostTrigger) {
        const actions = el('div', 'tl-actions');
        if (showCompact) {
          const compactBtn = el(
            'button',
            `tl-btn tl-btn-compact ${m.alertLevel === 'critical' ? 'is-critical' : ''}`,
            dict.btnCompact,
          );
          compactBtn.type = 'button';
          compactBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const inputEl = composerRootEl?.querySelector?.('textarea, [contenteditable="true"], [role="textbox"]');
            if (inputEl) {
              fillComposerText(inputEl, '/compact');
            }
            closePopover();
          });
          actions.appendChild(compactBtn);
        }
        if (hostTrigger) {
          const openBtn = el('button', 'tl-btn', dict.btnOpenPanel);
          openBtn.type = 'button';
          openBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            hostTrigger.click();
            closePopover();
          });
          actions.appendChild(openBtn);
        }
        popEl.appendChild(actions);
      }
    }

    win.__tokenLensNotifyPrefs = (nextPrefs) => {
      if (disposed) return;
      if (nextPrefs && typeof nextPrefs === 'object') {
        lastPrefs = nextPrefs;
        renderAll();
      }
      if (nextPrefs?.inlineStatus?.enabled !== false) {
        void pullOnce();
      }
    };

    function schedulePoll(delayMs) {
      if (disposed) return;
      win.clearTimeout(pollTimer);
      if (lastPrefs?.inlineStatus?.enabled === false) return;
      pollTimer = win.setTimeout(() => void pullOnce(), delayMs);
    }

    async function pullOnce() {
      if (disposed || fetching) return;
      if (lastPrefs?.inlineStatus?.enabled === false) return;
      fetching = true;
      try {
        const mounted = ensureShadowMounted();
        if (!mounted) {
          schedulePoll(3000);
          return;
        }
        const cascadeId = extractCascadeIdFromDom(doc, win.location, composerRootEl);
        const composerModel = extractComposerModel(composerRootEl);
        lastCascadeId = cascadeId;
        lastComposerModel = composerModel;
        const ovQuery = overviewCtrl?.getQuery?.() || { period: 'day', targetKey: null };

        const data = await bridge.call({
          action: 'getInlineState',
          cascadeId: cascadeId || '',
          composerModel: composerModel || '',
          statsPeriod: ovQuery.period || 'day',
          statsTargetKey: ovQuery.targetKey || '',
        });

        failCount = 0;
        lastState = data;
        if (data?.preferences) lastPrefs = data.preferences;
        renderAll();

        const hidden = doc.visibilityState === 'hidden';
        const running = Boolean(data?.metrics?.isRunning);
        schedulePoll(hidden ? 10000 : running ? 1800 : 5000);
      } catch {
        failCount++;
        renderAll();
        schedulePoll(failCount >= 2 ? 12000 : 4000);
      } finally {
        fetching = false;
        if (repullRequested && !disposed) {
          repullRequested = false;
          void pullOnce();
        }
      }
    }

    const onDocClick = (e) => {
      if (pinned && hostEl && e.target !== hostEl && !hostEl.contains(e.target)) {
        closePopover();
      }
    };
    const onDocKeydown = (e) => {
      if (e.key === 'Escape' && (pinned || hoverOpen)) {
        closePopover();
      }
    };
    const onVisibilityChange = () => {
      if (doc.visibilityState === 'visible') void pullOnce();
    };
    function tryImmediateOverviewSync() {
      if (disposed || failCount >= 2) return;
      const effPrefs = lastPrefs || lastState?.preferences;
      const ovWanted = effPrefs
        ? effPrefs.inlineStatus?.enabled !== false && effPrefs.inlineStatus?.showEmptyOverview !== false
        : readPrehideFlag() !== '0';
      if (!ovWanted) return;

      const hasMsgs = Boolean(doc.querySelector?.(HOME_ACTIVE_MSG_RE));
      if (hasMsgs) {
        armPrehide(false);
        overviewCtrl?.destroy();
        return;
      }

      const hasWelcome = Boolean(doc.querySelector?.(HOME_WELCOME_RE));
      if (!hasWelcome) return;

      ensureShadowMounted();
      if (composerRootEl && lastEmptyOverviewState) {
        const nextModel = extractComposerModel(composerRootEl);
        const optimisticState = nextModel && nextModel !== lastEmptyOverviewState.composerModel
          ? { ...lastEmptyOverviewState, composerModel: nextModel }
          : lastEmptyOverviewState;
        const ok = overviewCtrl?.sync({
          state: optimisticState,
          prefs: effPrefs || lastEmptyOverviewState.preferences,
          failCount: 0,
          composerRoot: composerRootEl,
        });
        if (ok) return;
      }
      armPrehide(true);
    }

    const destroy = () => {
      if (disposed) return;
      disposed = true;
      armPrehide(false);
      clearHoverTimers();
      win.clearTimeout(pollTimer);
      win.clearTimeout(mutationDebounceTimer);
      win.clearInterval(countdownTimer);
      resizeObs?.disconnect();
      mutationObs?.disconnect();
      doc.removeEventListener('click', onDocClick);
      doc.removeEventListener('keydown', onDocKeydown);
      doc.removeEventListener('visibilitychange', onVisibilityChange);
      win.removeEventListener('beforeunload', destroy);
      bridge.dispose();
      overviewCtrl?.destroy();
      receiptCtrl?.destroy();
      hostEl?.remove();
      win.__tokenLensInlineInstalled = false;
    };

    doc.addEventListener('click', onDocClick);
    doc.addEventListener('keydown', onDocKeydown);
    doc.addEventListener('visibilitychange', onVisibilityChange);
    win.addEventListener?.('beforeunload', destroy);

    if (typeof win.MutationObserver === 'function' && doc.body) {
      const isOwnMutationTarget = (node) => {
        const elNode = node && node.nodeType === 1 ? node : node?.parentElement;
        if (!elNode?.closest) return false;
        return Boolean(
          elNode.closest(`#${HOST_ID}, #tl-empty-overview-host, [data-tl-turn-receipt="1"]`),
        );
      };
      mutationObs = new win.MutationObserver((records) => {
        if (disposed || lastPrefs?.inlineStatus?.enabled === false) return;
        if (Array.isArray(records) && records.length > 0 && records.every((r) => isOwnMutationTarget(r.target))) {
          return;
        }
        tryImmediateOverviewSync();
        win.clearTimeout(mutationDebounceTimer);
        mutationDebounceTimer = win.setTimeout(() => {
          const mounted = ensureShadowMounted();
          if (!mounted) return;
          const nextCascade = extractCascadeIdFromDom(doc, win.location, composerRootEl);
          const nextModel = extractComposerModel(composerRootEl);
          if (nextCascade !== lastCascadeId || nextModel !== lastComposerModel) {
            if (nextCascade) overviewCtrl?.destroy();
            void pullOnce();
          } else if (lastState && !lastState.hasConversation) {
            overviewCtrl?.sync({
              state: lastState,
              prefs: lastPrefs || lastState.preferences,
              failCount,
              composerRoot: composerRootEl,
            });
          } else if (lastState?.hasConversation) {
            receiptCtrl?.sync({
              state: lastState,
              prefs: lastPrefs || lastState.preferences,
              failCount,
              composerRoot: composerRootEl,
            });
          }
        }, 45);
      });
      mutationObs.observe(doc.body, { childList: true, subtree: true });
    }

    win.__tokenLensInlineDestroy = destroy;
    tryImmediateOverviewSync();
    void pullOnce();
  }

  root.__tokenLensInlineHelpers = {
    cleanModelText,
    extractCascadeIdFromLocation,
    isExcludedSelectorChain,
    computeCollapseFlags,
    fillComposerText,
    formatCountdown,
    detectTheme,
    findComposerMountPoint,
    resolveInsertBeforeNode,
    extractCascadeIdFromDom,
    extractComposerModel,
    mountRuntime,
  };

  if (root && root.document && typeof root.document.createElement === 'function') {
    if (root.document.readyState === 'loading') {
      try {
        if (root.sessionStorage?.getItem?.(PREHIDE_FLAG_KEY) !== '0') {
          root.__tokenLensOverview?.setPrehide?.(root.document, true);
        }
      } catch {
        // 忽略受限存储上下文
      }
      root.document.addEventListener('DOMContentLoaded', () => mountRuntime(root));
    } else {
      mountRuntime(root);
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
