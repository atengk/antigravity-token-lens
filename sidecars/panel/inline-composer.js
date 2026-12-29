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
  const SCRIPT_VERSION = '2026-12-29-02';
  const PREHIDE_FLAG_KEY = 'tl:ov_prehide';
  const PREHIDE_FAILSAFE_MS = 1600;
  const HOME_WELCOME_RE = '[data-testid="home-greeting"], .agy-home, .home-greeting-mark, .home-greeting-title';
  const HOME_ACTIVE_MSG_RE =
    '[data-message-id], [data-testid*="conversation-turn" i], [data-testid*="user-message" i], [data-testid*="assistant-message" i], [data-testid="agent-response"]';
  const CALL_TIMEOUT_MS = 12000;
  const MAX_STALE_FAIL_COUNT = 6;
  const MAX_BAR_HIDE_FAIL_COUNT = 24;
  const QUOTA_STALE_GRACE_MS = 10 * 60 * 1000;

  const I18N = {
    'zh-CN': {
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
      btnCompactDraftCopied: '已有草稿·已复制',
      btnCompactDraftOnly: '已有草稿，请先清空',
      btnOpenPanel: '打开 Token Lens',
      btnSwitchPanel: '切至 Token Lens',
      btnOpenSettingsTitle: '打开 Token Lens 内嵌状态栏设置',
      quotaResetRefreshing: '待刷新',
      statusRunning: '生成中',
      statusRpc: 'RPC',
      statusTranscript: '离线',
      emptyConvHint: '当前为新对话，发送首条消息后展示上下文与速率',
    },
    en: {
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
      btnCompactDraftCopied: 'Draft kept · Copied',
      btnCompactDraftOnly: 'Draft kept · Clear first',
      btnOpenPanel: 'Open Token Lens',
      btnSwitchPanel: 'Switch to Token Lens',
      btnOpenSettingsTitle: 'Open Token Lens Inline Bar Settings',
      quotaResetRefreshing: 'Refreshing',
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

  const QUOTA_WINDOW_DURATION_SEC = {
    '5h': 5 * 3600,
    weekly: 7 * 86400,
  };

  function computeCollapseFlags(width, inlinePrefs = {}) {
    const enabledRate = inlinePrefs.showRate !== false;
    const enabledUsage = inlinePrefs.showUsage !== false;
    const enabledContext = inlinePrefs.showContext !== false;
    const enabledQuota = inlinePrefs.showQuota !== false;
    const enabledQuotaResetBar = enabledQuota && inlinePrefs.showQuotaResetBar !== false;

    const w = typeof width === 'number' && Number.isFinite(width) && width > 0 ? width : 720;
    // 优先级：上下文 > 配额数字 > 配额刷新进度条 > 会话/今日用量 > 生成速率
    const hideRate = w < 400;
    const hideUsage = w < 330;
    const hideResetBar = w < 330;
    const compactQuota = w < 270;

    return {
      rate: enabledRate && !hideRate,
      usage: enabledUsage && !hideUsage,
      context: enabledContext,
      quota: enabledQuota,
      quotaResetBar: enabledQuotaResetBar && !hideResetBar,
      compactQuota,
    };
  }

  function computeQuotaResetProgress(bucket, nowMs = Date.now(), receivedAtMs = nowMs) {
    if (!bucket || bucket.isIdleFull) {
      return { isIdleFull: true, liveSec: null, remainingRatio: null, elapsedRatio: null, needsRefresh: false };
    }
    let liveSec = null;
    if (typeof bucket.resetTime === 'string' && bucket.resetTime) {
      const targetMs = Date.parse(bucket.resetTime);
      if (Number.isFinite(targetMs)) {
        liveSec = Math.max(0, (targetMs - nowMs) / 1000);
      }
    }
    if (liveSec === null && typeof bucket.resetsInSec === 'number' && Number.isFinite(bucket.resetsInSec)) {
      const elapsedSinceFetch = Math.max(0, (nowMs - (receivedAtMs || nowMs)) / 1000);
      liveSec = Math.max(0, bucket.resetsInSec - elapsedSinceFetch);
    }
    const winKey = String(bucket.window || '').toLowerCase();
    const totalSec = QUOTA_WINDOW_DURATION_SEC[winKey] || null;
    const remainingRatio =
      liveSec !== null && totalSec ? Math.max(0, Math.min(1, liveSec / totalSec)) : null;
    // 环形进度表示周期内“走向下次重置的已推进比例”（0% 刚开局 -> 100% 即将/已重置），避免与剩余额度混淆
    const elapsedRatio =
      remainingRatio !== null
        ? Math.max(0, Math.min(1, 1 - remainingRatio))
        : typeof bucket.timeElapsedPct === 'number' && Number.isFinite(bucket.timeElapsedPct)
          ? Math.max(0, Math.min(1, bucket.timeElapsedPct / 100))
          : null;

    return {
      isIdleFull: false,
      liveSec,
      remainingRatio,
      elapsedRatio,
      needsRefresh: liveSec !== null && liveSec <= 0,
    };
  }

  function isDomNodeVisible(el) {
    if (!el) return false;
    if (el.offsetParent === null) {
      const rects = typeof el.getClientRects === 'function' ? el.getClientRects() : null;
      if (!rects || rects.length === 0) return false;
    }
    if (typeof el.getBoundingClientRect === 'function') {
      const rect = el.getBoundingClientRect();
      if (rect && rect.width === 0 && rect.height === 0) return false;
    }
    return true;
  }

  /**
   * 检查目标节点及其祖先链路是否均真实可见（识别缓存隐藏标签页、inert 或 CSS 隐藏态）。
   *
   * @param {Element|null} el 待检测元素
   * @param {Document} [doc=root.document] 文档对象
   * @param {Window} [win=root] 窗口对象
   * @return {boolean}
   */
  function isElementChainVisible(el, doc = root.document, win = root) {
    if (!el) return false;
    if (typeof doc?.contains === 'function' && !doc.contains(el)) return false;
    if (!isDomNodeVisible(el)) return false;
    let cur = el;
    let depth = 0;
    while (cur && cur !== doc?.body && cur !== doc?.documentElement && depth < 18) {
      if (cur.hidden === true || cur.inert === true) return false;
      if (cur.getAttribute?.('aria-hidden') === 'true') return false;
      if (cur.style?.display === 'none' || cur.style?.visibility === 'hidden') return false;
      try {
        const cs = win?.getComputedStyle?.(cur);
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0')) {
          return false;
        }
      } catch {
        // 忽略跨文档计算样式访问异常
      }
      cur = cur.parentElement;
      depth++;
    }
    return true;
  }

  function readComposerPlainText(inputEl) {
    if (!inputEl) return '';
    const tag = String(inputEl.tagName || '').toUpperCase();
    const raw =
      tag === 'TEXTAREA' || tag === 'INPUT'
        ? String(inputEl.value ?? '')
        : String(inputEl.innerText ?? inputEl.textContent ?? '');
    return raw.replace(/[\u200B-\u200D\uFEFF\u00A0]/g, ' ').trim();
  }

  function findEditableComposerInput(composerRoot, doc = root.document) {
    if (!composerRoot?.querySelectorAll) return null;
    const rawCandidates = [
      ...composerRoot.querySelectorAll('textarea, input[type="text"], [contenteditable="true"], [contenteditable=""], [role="textbox"]'),
    ];
    const valid = rawCandidates.filter((el) => {
      if (!el || el.disabled || el.readOnly) return false;
      if (el.getAttribute?.('aria-disabled') === 'true' || el.getAttribute?.('aria-readonly') === 'true') {
        return false;
      }
      if (hasExcludedAncestor(el)) return false;
      if (!isDomNodeVisible(el)) return false;
      let cur = el;
      while (cur) {
        if (cur.id === HOST_ID || cur.id === 'tl-empty-overview-host') return false;
        cur = cur.parentElement;
      }
      return true;
    });
    if (valid.length === 0) return null;
    // 若同时存在外层 [role="textbox"] 与内层实际可编辑节点，优先选择最内层真实控件
    const leaf = valid.find((el) => !valid.some((other) => other !== el && typeof el.contains === 'function' && el.contains(other)));
    return leaf || valid[0];
  }

  function applySelectionRange(el, doc, win, collapseToEnd = false) {
    try {
      if (!doc?.createRange || !win?.getSelection) return;
      const range = doc.createRange();
      range.selectNodeContents(el);
      if (collapseToEnd) range.collapse(false);
      const sel = win.getSelection();
      sel?.removeAllRanges?.();
      sel?.addRange?.(range);
    } catch {
      // 忽略选区调整异常
    }
  }

  function collapseSelectionToEnd(el, doc, win) {
    applySelectionRange(el, doc, win, true);
  }

  function selectAllContents(el, doc, win) {
    applySelectionRange(el, doc, win, false);
  }

  function fillComposerText(inputEl, text, opts = {}) {
    if (!inputEl) return false;
    const doc = opts.doc || inputEl.ownerDocument || root.document;
    const win = opts.win || root;
    try {
      if (typeof inputEl.focus === 'function') inputEl.focus();
      const tag = String(inputEl.tagName || '').toUpperCase();
      if (tag === 'TEXTAREA' || tag === 'INPUT') {
        if (inputEl._valueTracker && typeof inputEl._valueTracker.setValue === 'function') {
          inputEl._valueTracker.setValue('');
        }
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
        const inputEvt = opts.createInputEvent
          ? opts.createInputEvent('input')
          : typeof win.InputEvent === 'function'
            ? new win.InputEvent('input', { bubbles: true, inputType: 'insertText', data: text })
            : typeof root.Event === 'function'
              ? new root.Event('input', { bubbles: true })
              : { type: 'input' };
        inputEl.dispatchEvent?.(inputEvt);
        if (typeof root.Event === 'function') {
          inputEl.dispatchEvent?.(new root.Event('change', { bubbles: true }));
        }
        return true;
      }

      // 针对 contenteditable / Lexical / ProseMirror 等受控富文本编辑器依次尝试标准输入管道
      selectAllContents(inputEl, doc, win);

      if (typeof doc?.execCommand === 'function') {
        try {
          doc.execCommand('insertText', false, text);
          if (readComposerPlainText(inputEl) === text) {
            collapseSelectionToEnd(inputEl, doc, win);
            return true;
          }
        } catch {
          // 降级尝试其他输入路径
        }
      }

      if (typeof win?.ClipboardEvent === 'function' && typeof win?.DataTransfer === 'function') {
        try {
          const dt = new win.DataTransfer();
          dt.setData('text/plain', text);
          const pasteEvt = new win.ClipboardEvent('paste', {
            clipboardData: dt,
            bubbles: true,
            cancelable: true,
          });
          inputEl.dispatchEvent?.(pasteEvt);
          if (readComposerPlainText(inputEl) === text) {
            collapseSelectionToEnd(inputEl, doc, win);
            return true;
          }
        } catch {
          // 降级尝试 beforeinput / 文本节点直写
        }
      }

      if (typeof win?.InputEvent === 'function') {
        try {
          inputEl.dispatchEvent?.(
            new win.InputEvent('beforeinput', {
              bubbles: true,
              cancelable: true,
              inputType: 'insertText',
              data: text,
            }),
          );
          if (readComposerPlainText(inputEl) === text) {
            collapseSelectionToEnd(inputEl, doc, win);
            return true;
          }
        } catch {
          // 忽略 beforeinput 异常
        }
      }

      inputEl.textContent = text;
      const evt = opts.createInputEvent
        ? opts.createInputEvent('input')
        : typeof win?.InputEvent === 'function'
          ? new win.InputEvent('input', { bubbles: true, inputType: 'insertText', data: text })
          : typeof root.Event === 'function'
            ? new root.Event('input', { bubbles: true })
            : { type: 'input' };
      inputEl.dispatchEvent?.(evt);
      collapseSelectionToEnd(inputEl, doc, win);
      if (typeof win?.KeyboardEvent === 'function') {
        inputEl.dispatchEvent?.(new win.KeyboardEvent('keyup', { key: text.slice(-1), bubbles: true }));
      }
      return true;
    } catch {
      return false;
    }
  }

  function insertCompactIntoComposer(composerRoot, doc = root.document, win = root, opts = {}) {
    const inputEl =
      findEditableComposerInput(composerRoot, doc) ||
      composerRoot?.querySelector?.('textarea, [contenteditable="true"], [role="textbox"]');
    if (!inputEl) {
      return { ok: false, reason: 'input_not_found' };
    }
    const existing = readComposerPlainText(inputEl);
    if (existing !== '' && existing !== '/compact') {
      return { ok: false, reason: 'has_draft' };
    }
    if (existing === '/compact') {
      inputEl.focus?.();
      if (typeof inputEl.setSelectionRange === 'function') {
        inputEl.setSelectionRange(8, 8);
      } else {
        collapseSelectionToEnd(inputEl, doc, win);
      }
      return { ok: true, mode: 'already_present' };
    }
    const ok = fillComposerText(inputEl, '/compact', { ...opts, doc, win });
    if (!ok) return { ok: false, reason: 'fill_failed' };
    if (typeof win?.setTimeout === 'function') {
      win.setTimeout(() => {
        try {
          inputEl.focus?.();
          collapseSelectionToEnd(inputEl, doc, win);
        } catch {
          // 忽略二次聚焦异常
        }
      }, 0);
    }
    return { ok: true, mode: 'inserted' };
  }

  async function copyPlainTextInHost(text, doc = root.document, win = root) {
    if (!text) return false;
    try {
      if (win?.navigator?.clipboard?.writeText) {
        await win.navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // 回退 execCommand
    }
    if (!doc?.createElement || !doc?.body) return false;
    try {
      const ta = doc.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      doc.body.appendChild(ta);
      ta.focus?.();
      ta.select?.();
      const ok = Boolean(doc.execCommand?.('copy'));
      ta.remove?.();
      return ok;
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

  function findComposerMountPoint(doc, win = root) {
    if (!doc?.querySelectorAll) return null;
    const candidates = [];
    const explicitFooterSet = new Set();
    for (const sel of ['.agy-composer-footer', '[data-testid="input-box-bottom-toolbar"]']) {
      for (const el of doc.querySelectorAll(sel)) {
        explicitFooterSet.add(el);
        candidates.push(el);
      }
    }
    for (const trigger of doc.querySelectorAll('[data-testid="model-selector-trigger"]')) {
      if (!isElementChainVisible(trigger, doc, win)) continue;
      let cur = trigger.parentElement;
      for (let i = 0; i < 4 && cur; i++) {
        candidates.push(cur);
        cur = cur.parentElement;
      }
    }

    const seen = new Set();
    const activeEl = doc.activeElement || null;
    let bestMount = null;
    let bestScore = -1;

    for (const toolbar of candidates) {
      if (!toolbar || seen.has(toolbar)) continue;
      seen.add(toolbar);
      if (hasExcludedAncestor(toolbar)) continue;
      if (!isElementChainVisible(toolbar, doc, win)) continue;

      const isExplicitFooter = explicitFooterSet.has(toolbar);
      const containsInputDirectly = Boolean(
        toolbar.querySelector?.('textarea, [contenteditable="true"], [role="textbox"]'),
      );
      if (!isExplicitFooter && containsInputDirectly) continue;

      let composerRoot = toolbar;
      let fallbackComposerRoot = null;
      let verified = false;
      for (let d = 0; d < 6 && composerRoot; d++) {
        const hasModel = Boolean(composerRoot.querySelector?.('[data-testid="model-selector-trigger"]'));
        const hasSend = Boolean(findSendButton(composerRoot));
        const hasInput = Boolean(composerRoot.querySelector?.('textarea, [contenteditable="true"], [role="textbox"]'));
        if ((hasModel && hasInput) || (hasSend && hasInput)) {
          verified = true;
          break;
        }
        if (!fallbackComposerRoot && hasModel && hasSend) {
          fallbackComposerRoot = composerRoot;
        }
        composerRoot = composerRoot.parentElement;
      }
      if (!verified && fallbackComposerRoot) {
        composerRoot = fallbackComposerRoot;
        verified = true;
      }
      if (!verified) continue;

      const sendBtn = findSendButton(toolbar);
      const insertBeforeNode = resolveInsertBeforeNode(toolbar, sendBtn);
      const hasModelInToolbar = Boolean(toolbar.querySelector?.('[data-testid="model-selector-trigger"]'));
      const hasFocusedInput = Boolean(activeEl && activeEl !== doc.body && composerRoot.contains?.(activeEl));
      const childCount = toolbar.children?.length || 0;
      const score =
        (isExplicitFooter ? 20 : 0) +
        (hasFocusedInput ? 30 : 0) +
        (hasModelInToolbar ? 10 : 0) +
        (sendBtn ? 8 : 0) +
        (insertBeforeNode ? 6 : 0) +
        (childCount >= 2 ? 4 : 0);

      if (score > bestScore) {
        bestScore = score;
        bestMount = { toolbar, composerRoot, insertBeforeNode };
      }
    }
    return bestMount;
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

  const CLOSE_CONTROL_RE = /(?:\b(?:close|dismiss|remove|hide|collapse)\b|关闭|收起|隐藏|移除|×|✕|✖)/i;
  const ADD_PANE_CONTROL_RE = /(?:\b(?:add|new|open|more|tab|panel|pane|sidecar|plugin)\b|添加|新建|打开|更多|面板)/i;
  const EXPAND_PANE_RE = /(?:(?:aux|side|right).*?(?:pane|panel)|辅助面板|侧边面板)/i;
  const IGNORED_SCOPE_ATTRS = ['data-message-id'];

  function isInsideIgnoredAuxScope(el, composerRoot) {
    let cur = el;
    while (cur) {
      if (composerRoot && cur === composerRoot) return true;
      if (cur.id === HOST_ID || cur.id === 'tl-empty-overview-host') return true;
      if (cur.getAttribute?.('data-tl-turn-receipt') === '1') return true;
      for (const attr of IGNORED_SCOPE_ATTRS) {
        if (cur.getAttribute?.(attr) !== null && cur.getAttribute?.(attr) !== undefined) return true;
      }
      const tid = String(cur.getAttribute?.('data-testid') || '');
      // 保留顶栏右侧 toggle-aux-sidebar 按钮（新版 Antigravity 用来展开侧边辅助面板），仅排除真实侧栏容器
      if (
        /conversation-turn|user-message|assistant-message|agent-response/i.test(tid) ||
        (/sidebar/i.test(tid) && !/toggle[-_]aux[-_]sidebar/i.test(tid))
      ) {
        return true;
      }
      if (String(cur.tagName || '').toUpperCase() === 'NAV') return true;
      cur = cur.parentElement;
    }
    return false;
  }

  function readControlProbeText(el, includeClass = false) {
    if (!el) return '';
    const parts = [
      el.getAttribute?.('aria-label') || '',
      el.getAttribute?.('title') || '',
      el.getAttribute?.('data-testid') || '',
    ];
    if (includeClass && typeof el.className === 'string') parts.push(el.className);
    return parts.join(' ');
  }

  function isCloseOrDismissControl(el) {
    if (!el) return false;
    if (CLOSE_CONTROL_RE.test(readControlProbeText(el, true))) return true;
    const txt = String(el.textContent || '').replace(/\s+/g, '').trim();
    if (txt === '×' || txt === '✕' || txt === '✖' || txt.toLowerCase() === 'x') return true;
    // 若位于另一个 role="tab" 内部的子 <button>，通常就是该标签的关闭图标
    let parent = el.parentElement;
    while (parent) {
      if (parent.getAttribute?.('role') === 'tab' && String(el.tagName || '').toUpperCase() === 'BUTTON') {
        return true;
      }
      parent = parent.parentElement;
    }
    return false;
  }

  function isExplicitTabActive(el) {
    if (!el) return false;
    if (el.getAttribute?.('aria-selected') === 'true') return true;
    const cur = el.getAttribute?.('aria-current');
    if (cur === 'true' || cur === 'page') return true;
    if (el.getAttribute?.('aria-pressed') === 'true') return true;
    if (el.getAttribute?.('data-state') === 'active' || el.getAttribute?.('data-active') === 'true') return true;
    const cls = typeof el.className === 'string' ? el.className : '';
    return /\b(?:is-active|active|selected|is-selected)\b/i.test(cls) && !/\binactive\b/i.test(cls);
  }

  function isExplicitTabInactive(el) {
    if (!el) return false;
    if (el.getAttribute?.('aria-selected') === 'false') return true;
    if (el.getAttribute?.('data-state') === 'inactive' || el.getAttribute?.('data-active') === 'false') return true;
    return false;
  }

  function collectSiblingTabs(tabEl) {
    if (!tabEl) return [];
    let container = tabEl.parentElement;
    for (let depth = 0; depth < 3 && container; depth++) {
      if (container.getAttribute?.('role') === 'tablist') break;
      const directTabs = [...(container.children || [])].filter(
        (c) => c.tagName === 'BUTTON' || c.getAttribute?.('role') === 'tab',
      );
      if (directTabs.length >= 2) break;
      container = container.parentElement;
    }
    if (!container) return [];
    const list = container.querySelectorAll
      ? [...container.querySelectorAll('[role="tab"], button, a')]
      : [...(container.children || [])];
    return list.filter((item) => item && !isCloseOrDismissControl(item));
  }

  function hasVisibleTokenLensFrame(doc) {
    if (!doc?.querySelectorAll) return false;
    const frames = doc.querySelectorAll(
      'iframe[title*="Token Lens" i], webview[title*="Token Lens" i], [data-sidecar-id="token-lens"] iframe, [data-sidecar-id="token-lens"] webview',
    );
    for (const frame of frames) {
      if (isDomNodeVisible(frame)) return true;
    }
    return false;
  }

  function resolveTabVisualSignal(tabEl, siblings, win) {
    if (!win?.getComputedStyle || siblings.length < 2) return null;
    try {
      const parseAlpha = (bg) => {
        if (!bg || bg === 'transparent') return 0;
        const m = String(bg).match(/rgba?\([^,]+,[^,]+,[^,]+(?:,\s*([\d.]+))?\)/i);
        if (!m) return 0;
        return m[1] === undefined ? 1 : Number(m[1]);
      };
      const scoreOf = (el) => {
        const st = win.getComputedStyle(el);
        const alpha = parseAlpha(st?.backgroundColor);
        const weight = Number(st?.fontWeight) || (String(st?.fontWeight) === 'bold' ? 700 : 400);
        return (alpha > 0.03 ? 2 : 0) + (weight >= 600 ? 1 : 0);
      };
      const selfScore = scoreOf(tabEl);
      const otherScores = siblings.filter((s) => s !== tabEl).map(scoreOf);
      const maxOther = otherScores.length > 0 ? Math.max(...otherScores) : 0;
      if (selfScore > maxOther) return 'active';
      if (maxOther > selfScore) return 'inactive';
    } catch {
      // 忽略样式计算异常
    }
    return null;
  }

  function findTokenLensTabElement(doc, composerRoot) {
    if (!doc?.querySelectorAll) return null;
    const candidates = [
      ...doc.querySelectorAll(
        '[data-sidecar-id="token-lens"], [data-testid*="token-lens" i], [role="tab"], button[aria-label*="Token Lens" i], button[title*="Token Lens" i]',
      ),
    ];
    for (const el of candidates) {
      if (!el || !isDomNodeVisible(el)) continue;
      if (isInsideIgnoredAuxScope(el, composerRoot)) continue;
      if (isCloseOrDismissControl(el)) continue;
      const aria = String(el.getAttribute?.('aria-label') || '');
      const title = String(el.getAttribute?.('title') || '');
      const testId = String(el.getAttribute?.('data-testid') || '');
      const sidecarId = String(el.getAttribute?.('data-sidecar-id') || '');
      const cleanTxt = cleanModelText(el.textContent || '');
      const isMatch =
        sidecarId === 'token-lens' ||
        /token-lens/i.test(testId) ||
        /^Token Lens$/i.test(cleanTxt) ||
        /\bToken Lens\b/i.test(aria) ||
        /\bToken Lens\b/i.test(title);
      if (!isMatch) continue;
      // 如果是在 [role="menu"] 弹出菜单里的菜单项而非 Tab 栏，不要误判为已打开 Tab
      let parent = el.parentElement;
      let inMenu = false;
      while (parent) {
        const r = parent.getAttribute?.('role');
        if (r === 'menu' || r === 'listbox') {
          inMenu = true;
          break;
        }
        parent = parent.parentElement;
      }
      if (!inMenu) return el;
    }
    return null;
  }

  function isInTopRightAuxArea(el, win) {
    if (typeof el.getBoundingClientRect !== 'function') return true;
    const rect = el.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) return false;
    const vw = Number(win?.innerWidth) || 1280;
    return rect.top <= 160 && rect.left >= vw * 0.42;
  }

  function findHostAuxPaneAddButton(doc, win, composerRoot) {
    if (!doc?.querySelectorAll) return null;
    // 1. 先从已有 tablist 同一顶栏中查找末端 "+" 或新建标签按钮
    for (const tablist of doc.querySelectorAll('[role="tablist"]')) {
      if (!isDomNodeVisible(tablist) || isInsideIgnoredAuxScope(tablist, composerRoot)) continue;
      if (!isInTopRightAuxArea(tablist, win)) continue;
      let container = tablist;
      for (let d = 0; d < 2 && container; d++) {
        const btns = [...(container.querySelectorAll?.('button, [role="button"]') || [])];
        for (const btn of btns) {
          if (!isDomNodeVisible(btn) || isInsideIgnoredAuxScope(btn, composerRoot) || isCloseOrDismissControl(btn)) continue;
          if (btn.getAttribute?.('role') === 'tab') continue;
          const txt = String(btn.textContent || '').replace(/\s+/g, '').trim();
          if (txt === '+' || ADD_PANE_CONTROL_RE.test(readControlProbeText(btn))) {
            return btn;
          }
        }
        container = container.parentElement;
      }
    }

    // 2. 兜底扫描右上角区域具备显式新建/打开标签语义或纯 "+" 的按钮（绝不误抓输入框左下角 "+"）
    const explicitSelectors = [
      'button[aria-label*="Add" i]',
      'button[aria-label*="New tab" i]',
      'button[aria-label*="Open" i]',
      'button[aria-label*="Plugin" i]',
      'button[aria-label*="Sidecar" i]',
      'button[title*="Add" i]',
      'button[title*="New" i]',
      'button[title*="添加"]',
      'button[title*="新建"]',
      '[data-testid*="aux" i][data-testid*="add" i]',
      '[data-testid*="aux" i][data-testid*="new" i]',
      'button',
    ];
    const seen = new Set();
    for (const sel of explicitSelectors) {
      for (const btn of doc.querySelectorAll(sel)) {
        if (!btn || seen.has(btn)) continue;
        seen.add(btn);
        if (!isDomNodeVisible(btn) || isInsideIgnoredAuxScope(btn, composerRoot) || isCloseOrDismissControl(btn)) continue;
        if (!isInTopRightAuxArea(btn, win)) continue;
        const txt = String(btn.textContent || '').replace(/\s+/g, '').trim();
        if (txt === '+' || (sel !== 'button' && ADD_PANE_CONTROL_RE.test(readControlProbeText(btn)))) {
          return btn;
        }
      }
    }
    return null;
  }

  function findHostAuxPaneExpandButton(doc, win, composerRoot) {
    if (!doc?.querySelectorAll) return null;
    for (const btn of doc.querySelectorAll('button, [role="button"]')) {
      if (!btn || !isDomNodeVisible(btn) || isInsideIgnoredAuxScope(btn, composerRoot) || isCloseOrDismissControl(btn)) continue;
      if (!isInTopRightAuxArea(btn, win)) continue;
      if (EXPAND_PANE_RE.test(readControlProbeText(btn))) return btn;
    }
    return null;
  }

  function inspectAuxPaneState(doc, win = root, composerRoot = null) {
    if (!doc?.querySelectorAll) {
      return { status: 'unavailable', tabEl: null, addBtn: null, expandBtn: null };
    }
    const tabEl = findTokenLensTabElement(doc, composerRoot);
    if (tabEl) {
      if (isExplicitTabActive(tabEl) || hasVisibleTokenLensFrame(doc)) {
        return { status: 'open-active', tabEl, addBtn: null, expandBtn: null };
      }
      const siblings = collectSiblingTabs(tabEl);
      if (isExplicitTabInactive(tabEl) || siblings.some((s) => s !== tabEl && isExplicitTabActive(s))) {
        return { status: 'open-inactive', tabEl, addBtn: null, expandBtn: null };
      }
      const visualSignal = resolveTabVisualSignal(tabEl, siblings, win);
      if (visualSignal === 'inactive') {
        return { status: 'open-inactive', tabEl, addBtn: null, expandBtn: null };
      }
      // 宁缺毋滥反关闭守卫：若无法确证为非激活态，绝不冒风险点击未知是否 toggle 的标签
      return { status: 'open-active', tabEl, addBtn: null, expandBtn: null };
    }

    const addBtn = findHostAuxPaneAddButton(doc, win, composerRoot);
    if (addBtn) {
      return { status: 'closed', tabEl: null, addBtn, expandBtn: null };
    }
    const expandBtn = findHostAuxPaneExpandButton(doc, win, composerRoot);
    if (expandBtn) {
      return { status: 'closed', tabEl: null, addBtn: null, expandBtn };
    }
    return { status: 'unavailable', tabEl: null, addBtn: null, expandBtn: null };
  }

  function findTokenLensMenuItem(doc, composerRoot) {
    if (!doc?.querySelectorAll) return null;
    const selectors = [
      '[role="menu"] [role="menuitem"]',
      '[role="menu"] button',
      '[role="listbox"] [role="option"]',
      '[data-radix-popper-content-wrapper] button',
      '[data-radix-popper-content-wrapper] [role="menuitem"]',
      '[role="menuitem"]',
      '[role="option"]',
    ];
    for (const sel of selectors) {
      for (const item of doc.querySelectorAll(sel)) {
        if (!item || !isDomNodeVisible(item) || isInsideIgnoredAuxScope(item, composerRoot)) continue;
        if (isCloseOrDismissControl(item)) continue;
        const txt = cleanModelText(item.textContent || '');
        const aria = String(item.getAttribute?.('aria-label') || '');
        const sidecarId = String(item.getAttribute?.('data-sidecar-id') || '');
        if (
          sidecarId === 'token-lens' ||
          /^Token Lens(?:\s|$)/i.test(txt) ||
          /^Token Lens(?:\s|$)/i.test(aria)
        ) {
          return item;
        }
      }
    }
    return null;
  }

  async function activateTokenLensPane(doc, win = root, composerRoot = null) {
    const waitTick = (ms = 35) =>
      new Promise((resolve) => {
        if (typeof win?.setTimeout === 'function') win.setTimeout(resolve, ms);
        else resolve();
      });

    let state = inspectAuxPaneState(doc, win, composerRoot);
    if (state.status === 'open-active') {
      return { ok: true, mode: 'already_active' };
    }
    if (state.status === 'open-inactive' && state.tabEl) {
      state.tabEl.click();
      return { ok: true, mode: 'switched_tab' };
    }
    if (state.status !== 'closed') {
      return { ok: false, reason: 'unavailable' };
    }

    if (!state.addBtn && state.expandBtn) {
      state.expandBtn.click();
      for (let i = 0; i < 10; i++) {
        await waitTick(35);
        state = inspectAuxPaneState(doc, win, composerRoot);
        if (state.status === 'open-active') return { ok: true, mode: 'expanded_active' };
        if (state.status === 'open-inactive' && state.tabEl) {
          state.tabEl.click();
          return { ok: true, mode: 'expanded_switched' };
        }
        if (state.addBtn) break;
      }
    }

    if (!state.addBtn) {
      return { ok: false, reason: 'add_button_not_found' };
    }

    state.addBtn.click();
    for (let i = 0; i < 14; i++) {
      const menuItem = findTokenLensMenuItem(doc, composerRoot);
      if (menuItem) {
        menuItem.click();
        return { ok: true, mode: 'opened_from_menu' };
      }
      await waitTick(35);
    }

    // 未能定位菜单项时温和关闭菜单避免残留浮层
    if (typeof win?.KeyboardEvent === 'function' && doc?.dispatchEvent) {
      doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    }
    return { ok: false, reason: 'menu_item_not_found' };
  }

  function findHostAuxPaneTrigger(doc) {
    const state = inspectAuxPaneState(doc, root, null);
    if (state.status === 'open-inactive') return state.tabEl;
    if (state.status === 'closed') return state.addBtn || state.expandBtn;
    return null;
  }

  const RING_RADIUS = 6.5;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

  function computeQuotaRingDashoffset(ratio, circumference = RING_CIRCUMFERENCE) {
    const clamped = typeof ratio === 'number' && Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : 0;
    return Number((circumference * (1 - clamped)).toFixed(2));
  }

  function createHollowRingSvg({ svgClass, trackClass, fillClass, ratio }) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = root.document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 18 18');
    svg.setAttribute('class', svgClass);
    svg.setAttribute('aria-hidden', 'true');

    const track = root.document.createElementNS(ns, 'circle');
    track.setAttribute('cx', '9');
    track.setAttribute('cy', '9');
    track.setAttribute('r', String(RING_RADIUS));
    track.setAttribute('class', trackClass);

    const fill = root.document.createElementNS(ns, 'circle');
    fill.setAttribute('cx', '9');
    fill.setAttribute('cy', '9');
    fill.setAttribute('r', String(RING_RADIUS));
    fill.setAttribute('class', fillClass);
    fill.setAttribute('stroke-dasharray', `${RING_CIRCUMFERENCE.toFixed(2)} ${RING_CIRCUMFERENCE.toFixed(2)}`);
    fill.setAttribute('stroke-dashoffset', String(computeQuotaRingDashoffset(ratio)));
    fill.setAttribute('transform', 'rotate(-90 9 9)');

    svg.append(track, fill);
    return { svg, fill };
  }

  function createContextMiniBar(pct, level, doc = root.document) {
    const clamped = typeof pct === 'number' && Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
    const bar = doc.createElement('span');
    bar.className = 'tl-ctx-bar';
    bar.setAttribute('aria-hidden', 'true');
    const fill = doc.createElement('span');
    fill.className = `tl-ctx-fill is-${level || 'normal'}`;
    // 低占用（>0%）保留最小可见填充宽度，避免空白轨道误判为 0%
    fill.style.width = clamped > 0 ? `${Math.max(10, clamped).toFixed(1)}%` : '0%';
    bar.appendChild(fill);
    return bar;
  }

  function createQuotaResetRing(ratio) {
    return createHollowRingSvg({
      svgClass: 'qring',
      trackClass: 'qring-track',
      fillClass: 'qring-fill',
      ratio,
    });
  }

  const SHADOW_CSS = `
    :host {
      display: inline-flex;
      align-items: center;
      position: relative;
      flex: 0 0 auto;
      margin-left: auto;
      margin-right: 2px;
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
      --tl-qring-track: rgba(148, 163, 184, 0.24);
      --tl-qring-fill: rgba(8, 145, 178, 0.82);
      --tl-accent: var(--primary, #2563eb);
      --tl-ok: var(--primary, #2563eb);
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
      --tl-qring-track: rgba(148, 163, 184, 0.24);
      --tl-qring-fill: rgba(56, 189, 248, 0.80);
      --tl-accent: var(--primary, #3186ff);
      --tl-ok: var(--primary, #3186ff);
      --tl-warn: #f59e0b;
      --tl-crit: #f87171;
      --tl-shadow: 0 16px 38px rgba(0, 0, 0, 0.45);
    }
    .tl-pill {
      display: inline-flex;
      align-items: center;
      gap: 0;
      height: 24px;
      padding: 0 5px;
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
      gap: 3px;
    }
    .tl-seg-tight {
      gap: 0;
    }
    .tl-dim {
      color: var(--tl-muted);
      font-weight: 400;
    }
    .tl-num {
      font-weight: 550;
      color: inherit;
    }
    .tl-qitem {
      display: inline-flex;
      align-items: center;
      gap: 2px;
    }
    .qring {
      width: 11px;
      height: 11px;
      flex-shrink: 0;
      display: block;
    }
    .qring-track {
      fill: none;
      stroke: var(--tl-qring-track);
      stroke-width: 2.1;
    }
    .qring-fill {
      fill: none;
      stroke: var(--tl-qring-fill);
      stroke-width: 2.1;
      stroke-linecap: round;
      transition: stroke-dashoffset 0.25s ease;
    }
    .tl-dot {
      margin: 0 3.5px;
      color: var(--tl-dot);
      font-weight: 600;
      pointer-events: none;
    }
    .tl-slash {
      margin: 0 1px;
      color: var(--tl-dot);
    }
    .tl-slash-q {
      margin: 0 2px;
    }
    .tl-muted {
      color: var(--tl-muted);
    }
    .is-warn { color: var(--tl-warn); font-weight: 600; }
    .is-critical { color: var(--tl-crit); font-weight: 650; }
    .tl-ctx-bar {
      display: inline-flex;
      align-items: center;
      width: 22px;
      height: 5px;
      border-radius: 999px;
      background: var(--tl-track);
      overflow: hidden;
      flex-shrink: 0;
    }
    .tl-ctx-fill {
      height: 100%;
      border-radius: 999px;
      transition: width 0.25s ease;
    }
    .tl-ctx-fill.is-normal { background: var(--tl-ok); }
    .tl-ctx-fill.is-warn { background: var(--tl-warn); }
    .tl-ctx-fill.is-critical { background: var(--tl-crit); }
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
    .tl-btn-icon {
      padding: 0 7px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      line-height: 1;
    }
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
    .tl-btn-compact.is-draft-notice {
      border-color: color-mix(in srgb, var(--tl-accent) 60%, transparent);
      color: var(--tl-accent);
      background: color-mix(in srgb, var(--tl-accent) 12%, transparent);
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
    let ancestorObs = null;
    let pollTimer = null;
    let remountRetryTimer = null;
    let countdownTimer = null;
    let barCountdownTimer = null;
    let hoverOpenTimer = null;
    let hoverCloseTimer = null;
    let mutationDebounceTimer = null;
    let countdownTargets = [];
    let barResetTargets = [];
    let pinned = false;
    let hoverOpen = false;
    let failCount = 0;
    let lastState = null;
    let lastStateReceivedAtMs = Date.now();
    let lastGoodQuota = null;
    let lastGoodQuotaModel = null;
    let lastGoodQuotaAtMs = 0;
    let lastZeroRefreshAtMs = 0;
    let compactNotice = null;
    let compactNoticeTimer = null;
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

    const openPanelSettingsFromHost = (tab = 'inline') => {
      void bridge.call({ action: 'openPanelSettings', tab }).catch(() => {});
      void activateTokenLensPane(doc, win, composerRootEl);
    };

    const overviewCtrl =
      root.__tokenLensOverview?.createOverviewController?.({
        doc,
        win,
        detectTheme,
        formatCountdown,
        findHostAuxPaneTrigger,
        auxPaneCtrl: {
          inspect: () => inspectAuxPaneState(doc, win, composerRootEl),
          activate: () => activateTokenLensPane(doc, win, composerRootEl),
          openSettings: (tab = 'inline') => openPanelSettingsFromHost(tab),
        },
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

    function formatQuotaHoverTip(buckets, dict, nowMs) {
      return buckets
        .map((b) => {
          const lbl = b.window === '5h' ? dict.win5h : b.window === 'weekly' ? dict.winWeekly : b.displayName;
          const pct = b.remainingPct !== null ? `${Math.round(b.remainingPct)}%` : '--';
          const prog = computeQuotaResetProgress(b, nowMs, lastStateReceivedAtMs);
          if (prog.isIdleFull) return `${lbl} ${pct} (${dict.popQuotaFull})`;
          if (prog.needsRefresh) return `${lbl} ${pct} (${dict.quotaResetRefreshing})`;
          const cd = formatCountdown(b.resetTime, prog.liveSec ?? b.resetsInSec);
          const resetPctText = prog.elapsedRatio !== null ? ` · ${Math.round(prog.elapsedRatio * 100)}%` : '';
          return cd ? `${lbl} ${pct} · ${cd} ${dict.popResetIn}${resetPctText}` : `${lbl} ${pct}`;
        })
        .join(' | ');
    }

    function updateBarResetCountdowns() {
      win.clearTimeout(barCountdownTimer);
      barCountdownTimer = null;
      if (disposed || barResetTargets.length === 0) return;

      const nowMs = Date.now();
      let minLiveSec = Infinity;
      let shouldRefresh = false;

      for (const target of barResetTargets) {
        if (target.segEl && Array.isArray(target.buckets) && target.dict) {
          target.segEl.title = formatQuotaHoverTip(target.buckets, target.dict, nowMs);
        }
        for (const item of target.bars || []) {
          const prog = computeQuotaResetProgress(item.bucket, nowMs, lastStateReceivedAtMs);
          if (prog.isIdleFull || prog.elapsedRatio === null) {
            item.fillEl.setAttribute('stroke-dashoffset', RING_CIRCUMFERENCE.toFixed(2));
            continue;
          }
          item.fillEl.setAttribute('stroke-dashoffset', String(computeQuotaRingDashoffset(prog.elapsedRatio)));
          if (prog.liveSec !== null && prog.liveSec < minLiveSec) {
            minLiveSec = prog.liveSec;
          }
          if (prog.needsRefresh) shouldRefresh = true;
        }
      }

      if (shouldRefresh && nowMs - lastZeroRefreshAtMs >= 10_000) {
        lastZeroRefreshAtMs = nowMs;
        void pullOnce();
      }

      if (doc.visibilityState !== 'hidden' && Number.isFinite(minLiveSec)) {
        const nextDelay = minLiveSec <= 120 ? 1000 : 15000;
        barCountdownTimer = win.setTimeout(updateBarResetCountdowns, nextDelay);
      }
    }

    function updatePopoverCountdowns() {
      const nowMs = Date.now();
      for (const item of countdownTargets) {
        const b = item.bucket;
        const dict = item.dict;
        const pctText = b.remainingPct !== null ? `${b.remainingPct.toFixed(1)}%` : '—';
        const prog = computeQuotaResetProgress(b, nowMs, lastStateReceivedAtMs);
        const cd = prog.isIdleFull
          ? dict.popQuotaFull
          : prog.needsRefresh
            ? dict.quotaResetRefreshing
            : formatCountdown(b.resetTime, prog.liveSec ?? b.resetsInSec);
        item.span.textContent = cd
          ? `${pctText} · ${cd}${prog.isIdleFull || prog.needsRefresh ? '' : ` ${dict.popResetIn}`}`
          : pctText;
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

    function rebindAncestorObserver(targetToolbar) {
      ancestorObs?.disconnect();
      ancestorObs = null;
      if (!targetToolbar || typeof win.MutationObserver !== 'function') return;
      ancestorObs = new win.MutationObserver(() => {
        if (disposed || lastPrefs?.inlineStatus?.enabled === false) return;
        if (!isElementChainVisible(toolbarEl, doc, win) || !isElementChainVisible(composerRootEl, doc, win)) {
          ensureShadowMounted();
          tryImmediateOverviewSync();
        }
      });
      let cur = targetToolbar;
      let depth = 0;
      while (cur && cur !== doc.body && cur !== doc.documentElement && depth < 16) {
        ancestorObs.observe(cur, {
          attributes: true,
          attributeFilter: ['style', 'class', 'hidden', 'aria-hidden', 'inert'],
        });
        cur = cur.parentElement;
        depth++;
      }
    }

    function scheduleRemountRetry() {
      if (disposed || remountRetryTimer) return;
      remountRetryTimer = win.setTimeout(() => {
        remountRetryTimer = null;
        if (disposed || lastPrefs?.inlineStatus?.enabled === false) return;
        const ok = ensureShadowMounted();
        if (ok) {
          const nextCascade = extractCascadeIdFromDom(doc, win.location, composerRootEl);
          const nextModel = extractComposerModel(composerRootEl);
          if (nextCascade !== lastCascadeId || nextModel !== lastComposerModel) {
            if (nextCascade) overviewCtrl?.destroy();
            void pullOnce();
          }
        }
      }, 250);
    }

    function ensureShadowMounted() {
      const activeEl = doc.activeElement || null;
      const activeInOtherEditor = Boolean(
        activeEl &&
          activeEl !== doc.body &&
          composerRootEl &&
          !composerRootEl.contains?.(activeEl) &&
          (activeEl.tagName === 'TEXTAREA' ||
            activeEl.getAttribute?.('contenteditable') === 'true' ||
            activeEl.getAttribute?.('contenteditable') === '' ||
            activeEl.getAttribute?.('role') === 'textbox'),
      );
      if (
        !activeInOtherEditor &&
        hostEl &&
        doc.contains(hostEl) &&
        toolbarEl &&
        composerRootEl &&
        hostEl.parentElement === toolbarEl &&
        isElementChainVisible(toolbarEl, doc, win) &&
        isElementChainVisible(composerRootEl, doc, win)
      ) {
        if (
          hostEl.style.display === 'none' &&
          lastState?.ok &&
          lastPrefs?.inlineStatus?.enabled !== false &&
          failCount < MAX_BAR_HIDE_FAIL_COUNT
        ) {
          renderAll();
        }
        return true;
      }
      const prevToolbar = toolbarEl;
      const mount = findComposerMountPoint(doc, win);
      if (!mount) {
        scheduleRemountRetry();
        return false;
      }
      win.clearTimeout(remountRetryTimer);
      remountRetryTimer = null;

      const wasConnected = Boolean(hostEl && doc.contains(hostEl));
      toolbarEl = mount.toolbar;
      composerRootEl = mount.composerRoot;
      rebindAncestorObserver(toolbarEl);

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
          if (w > 0) toolbarWidth = w;
          renderAll();
        });
        resizeObs.observe(toolbarEl);
      } else {
        toolbarWidth = toolbarEl.clientWidth || 720;
      }

      const measuredWidth =
        toolbarEl.clientWidth ||
        (typeof toolbarEl.getBoundingClientRect === 'function' ? Math.round(toolbarEl.getBoundingClientRect().width) : 0);
      if ((!wasConnected || prevToolbar !== toolbarEl || hostEl.style.display === 'none') && lastState?.ok) {
        if (measuredWidth > 0) toolbarWidth = measuredWidth;
        renderAll();
      }

      return true;
    }

    function el(tag, className, text) {
      const node = doc.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined && text !== null) node.textContent = String(text);
      return node;
    }

    function resolveEffectiveQuota(stateObj) {
      const q = stateObj?.quota;
      if (q?.available && Array.isArray(q.buckets) && q.buckets.length > 0) return q;
      if (
        lastGoodQuota &&
        Date.now() - lastGoodQuotaAtMs <= QUOTA_STALE_GRACE_MS &&
        (!stateObj?.composerModel || !lastGoodQuotaModel || stateObj.composerModel === lastGoodQuotaModel)
      ) {
        return lastGoodQuota;
      }
      return q || null;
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
      const shouldHideOnFailure =
        !lastState?.ok || (failCount >= MAX_BAR_HIDE_FAIL_COUNT);
      if (shouldHideOnFailure) {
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
      const q = resolveEffectiveQuota(lastState);
      const segments = [];
      barResetTargets = [];
      win.clearTimeout(barCountdownTimer);
      barCountdownTimer = null;

      if (m && flags.rate && m.latestRate !== null) {
        const prefix = m.isEstimatedRate ? '~' : '';
        const rateVal = `${prefix}${m.latestRate.toFixed(1)}`;
        const seg = el('span', 'tl-seg');
        seg.title = `${dict.popRate}: ${rateVal} ${dict.rateUnit}`;
        seg.append(
          el('span', 'tl-num', rateVal),
          el('span', 'tl-dim', dict.rateUnit),
        );
        segments.push(seg);
      }
      if (flags.usage) {
        const sessionText = m?.sessionText || null;
        const dailyText = u?.dailyText || null;
        if (sessionText && dailyText) {
          const seg = el('span', 'tl-seg tl-seg-tight');
          seg.title = `${dict.popSessionTotal}: ${sessionText} · ${dict.popDailyTotal}: ${dailyText}`;
          seg.append(
            el('span', 'tl-num', sessionText),
            el('span', 'tl-slash', '/'),
            el('span', 'tl-num', dailyText),
          );
          segments.push(seg);
        } else if (dailyText) {
          const seg = el('span', 'tl-seg');
          seg.title = `${dict.popDailyTotal}: ${dailyText}`;
          seg.appendChild(el('span', 'tl-num', dailyText));
          segments.push(seg);
        } else if (sessionText) {
          const seg = el('span', 'tl-seg');
          seg.title = `${dict.popSessionTotal}: ${sessionText}`;
          seg.appendChild(el('span', 'tl-num', sessionText));
          segments.push(seg);
        }
      }
      if (m && flags.context && m.usedPercent !== null) {
        const seg = el('span', 'tl-seg');
        const pctRounded = Math.round(m.usedPercent);
        seg.title =
          m.usedText && m.maxText
            ? `${dict.popCtx}: ${pctRounded}% (${m.usedText} / ${m.maxText})`
            : `${dict.popCtx}: ${pctRounded}%`;
        seg.appendChild(createContextMiniBar(m.usedPercent, m.alertLevel, doc));
        // 达到注意/预警阈值时点亮高亮百分比，平时仅以微进度条呈现保持零干扰
        if (m.alertLevel === 'warn' || m.alertLevel === 'critical') {
          seg.appendChild(el('span', `tl-num is-${m.alertLevel}`, `${pctRounded}%`));
        }
        segments.push(seg);
      }
      if (flags.quota && q?.available && Array.isArray(q.buckets) && q.buckets.length > 0) {
        const seg = el('span', 'tl-seg');
        const fmtPctStr = (b) => (b.remainingPct !== null ? `${Math.round(b.remainingPct)}%` : '--');
        const lblOf = (b) => (b.window === '5h' ? dict.win5h : b.window === 'weekly' ? dict.winWeekly : b.displayName);
        const nowMs = Date.now();
        const barList = [];
        const buildQuotaItemNode = (b) => {
          const numCls = b.alertLevel !== 'normal' ? `tl-num is-${b.alertLevel}` : 'tl-num';
          const numSpan = el('span', numCls, fmtPctStr(b));
          const prog = computeQuotaResetProgress(b, nowMs, lastStateReceivedAtMs);
          if (!flags.quotaResetBar || prog.isIdleFull || prog.elapsedRatio === null) {
            return numSpan;
          }
          const wrap = el('span', 'tl-qitem');
          const ring = createQuotaResetRing(prog.elapsedRatio);
          wrap.append(ring.svg, numSpan);
          barList.push({ bucket: b, fillEl: ring.fill });
          return wrap;
        };

        if (q.buckets.length >= 2 && !flags.compactQuota) {
          const b0 = q.buckets[0];
          const b1 = q.buckets[1];
          seg.className = 'tl-seg tl-seg-tight';
          seg.title = formatQuotaHoverTip([b0, b1], dict, nowMs);
          seg.append(
            buildQuotaItemNode(b0),
            el('span', 'tl-slash tl-slash-q', '/'),
            buildQuotaItemNode(b1),
          );
          barResetTargets.push({ segEl: seg, buckets: [b0, b1], dict, bars: barList });
        } else {
          // 极窄或单桶场景优先展示余量最低的桶，保留窗口短标区分 5h 与周桶
          const picked = q.buckets.reduce((best, cur) => {
            const br = best.remainingPct ?? 100;
            const cr = cur.remainingPct ?? 100;
            return cr < br ? cur : best;
          }, q.buckets[0]);
          seg.title = formatQuotaHoverTip([picked], dict, nowMs);
          seg.append(el('span', 'tl-dim', lblOf(picked)), buildQuotaItemNode(picked));
          barResetTargets.push({ segEl: seg, buckets: [picked], dict, bars: barList });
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
        if (barResetTargets.length > 0) {
          updateBarResetCountdowns();
        }
      }

      const ovWanted = prefs?.inlineStatus?.enabled !== false && prefs?.inlineStatus?.showEmptyOverview !== false;
      if (prefs) writePrehideFlag(ovWanted);

      if (lastState?.ok && !lastState.hasConversation && lastState.overview) {
        lastEmptyOverviewState = lastState;
      }

      if (!ovWanted || lastState?.hasConversation || failCount >= MAX_STALE_FAIL_COUNT) {
        armPrehide(false);
      }

      const effectiveFailCount = failCount >= MAX_STALE_FAIL_COUNT ? failCount : 0;

      overviewCtrl?.sync({
        state: lastState,
        prefs,
        failCount: effectiveFailCount,
        composerRoot: composerRootEl,
      });

      receiptCtrl?.sync({
        state: lastState,
        prefs,
        failCount: effectiveFailCount,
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
      const q = resolveEffectiveQuota(lastState);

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
      const auxState = inspectAuxPaneState(doc, win, composerRootEl);
      const showOpenBtn = auxState.status === 'closed' || auxState.status === 'open-inactive';
      const showSettingsBtn = auxState.status !== 'unavailable';

      if (showCompact || showOpenBtn || showSettingsBtn) {
        const actions = el('div', 'tl-actions');
        if (showCompact) {
          const activeNotice = compactNotice && compactNotice.expiresAt > Date.now() ? compactNotice : null;
          if (!activeNotice) compactNotice = null;
          const btnCls = activeNotice
            ? 'tl-btn tl-btn-compact is-draft-notice'
            : `tl-btn tl-btn-compact ${m.alertLevel === 'critical' ? 'is-critical' : ''}`;
          const compactBtn = el('button', btnCls, activeNotice ? activeNotice.text : dict.btnCompact);
          compactBtn.type = 'button';
          compactBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const res = insertCompactIntoComposer(composerRootEl || doc, doc, win);
            if (res.ok) {
              compactNotice = null;
              win.clearTimeout(compactNoticeTimer);
              closePopover();
              return;
            }
            if (res.reason === 'has_draft') {
              pinned = true;
              void copyPlainTextInHost('/compact', doc, win).then((copied) => {
                compactNotice = {
                  text: copied ? dict.btnCompactDraftCopied : dict.btnCompactDraftOnly,
                  expiresAt: Date.now() + 2400,
                };
                win.clearTimeout(compactNoticeTimer);
                compactNoticeTimer = win.setTimeout(() => {
                  compactNotice = null;
                  if (pinned || hoverOpen) renderPopover();
                }, 2450);
                if (pinned || hoverOpen) renderPopover();
              });
              return;
            }
            closePopover();
          });
          actions.appendChild(compactBtn);
        }
        if (showOpenBtn) {
          const openLabel = auxState.status === 'open-inactive' ? dict.btnSwitchPanel : dict.btnOpenPanel;
          const openBtn = el('button', 'tl-btn', openLabel);
          openBtn.type = 'button';
          openBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            void activateTokenLensPane(doc, win, composerRootEl);
            closePopover();
          });
          actions.appendChild(openBtn);
        }
        if (showSettingsBtn) {
          const gearBtn = el('button', 'tl-btn tl-btn-icon', '⚙');
          gearBtn.type = 'button';
          gearBtn.title = dict.btnOpenSettingsTitle;
          gearBtn.setAttribute('aria-label', dict.btnOpenSettingsTitle);
          gearBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            openPanelSettingsFromHost('inline');
            closePopover();
          });
          actions.appendChild(gearBtn);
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

        if (!data || data.ok !== true) {
          throw new Error(data?.error || 'inline_state_invalid');
        }

        failCount = 0;
        lastState = data;
        lastStateReceivedAtMs = Date.now();
        if (data?.quota?.available && Array.isArray(data.quota.buckets) && data.quota.buckets.length > 0) {
          lastGoodQuota = data.quota;
          lastGoodQuotaModel = composerModel || data.composerModel || null;
          lastGoodQuotaAtMs = lastStateReceivedAtMs;
        }
        if (data?.preferences) lastPrefs = data.preferences;
        renderAll();

        const hidden = doc.visibilityState === 'hidden';
        const running = Boolean(data?.metrics?.isRunning);
        schedulePoll(hidden ? 10000 : running ? 1800 : 5000);
      } catch {
        failCount++;
        renderAll();
        schedulePoll(failCount >= MAX_STALE_FAIL_COUNT ? 12000 : 3500);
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
      if (doc.visibilityState === 'visible') {
        ensureShadowMounted();
        void pullOnce();
      }
    };
    const onFocusIn = () => {
      if (disposed || lastPrefs?.inlineStatus?.enabled === false) return;
      const mounted = ensureShadowMounted();
      if (!mounted) return;
      const nextCascade = extractCascadeIdFromDom(doc, win.location, composerRootEl);
      const nextModel = extractComposerModel(composerRootEl);
      if (nextCascade !== lastCascadeId || nextModel !== lastComposerModel) {
        if (nextCascade) overviewCtrl?.destroy();
        void pullOnce();
      }
    };
    function tryImmediateOverviewSync() {
      if (disposed || failCount >= MAX_STALE_FAIL_COUNT) return;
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
      win.clearTimeout(remountRetryTimer);
      win.clearTimeout(barCountdownTimer);
      win.clearTimeout(compactNoticeTimer);
      win.clearTimeout(mutationDebounceTimer);
      win.clearInterval(countdownTimer);
      resizeObs?.disconnect();
      mutationObs?.disconnect();
      ancestorObs?.disconnect();
      doc.removeEventListener?.('click', onDocClick);
      doc.removeEventListener?.('keydown', onDocKeydown);
      doc.removeEventListener?.('visibilitychange', onVisibilityChange);
      doc.removeEventListener?.('focusin', onFocusIn, true);
      win.removeEventListener?.('beforeunload', destroy);
      bridge.dispose();
      overviewCtrl?.destroy();
      receiptCtrl?.destroy();
      hostEl?.remove();
      delete win.__tokenLensProbeTarget;
      delete win.__tokenLensInsertCompact;
      win.__tokenLensInlineInstalled = false;
    };

    doc.addEventListener('click', onDocClick);
    doc.addEventListener('keydown', onDocKeydown);
    doc.addEventListener('visibilitychange', onVisibilityChange);
    doc.addEventListener('focusin', onFocusIn, true);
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
        // React 在输入、贴图或切换语音/发送按钮时可能卸载、隐藏或重建底栏节点，必须无防抖立即重挂
        if (
          !hostEl ||
          !doc.contains(hostEl) ||
          !toolbarEl ||
          !doc.contains(toolbarEl) ||
          !composerRootEl ||
          !doc.contains(composerRootEl) ||
          hostEl.parentElement !== toolbarEl ||
          !isElementChainVisible(toolbarEl, doc, win) ||
          !isElementChainVisible(composerRootEl, doc, win)
        ) {
          ensureShadowMounted();
        }
        tryImmediateOverviewSync();
        win.clearTimeout(mutationDebounceTimer);
        mutationDebounceTimer = win.setTimeout(() => {
          const mounted = ensureShadowMounted();
          if (!mounted) return;
          const nextCascade = extractCascadeIdFromDom(doc, win.location, composerRootEl);
          const nextModel = extractComposerModel(composerRootEl);
          const effFail = failCount >= MAX_STALE_FAIL_COUNT ? failCount : 0;
          if (nextCascade !== lastCascadeId || nextModel !== lastComposerModel) {
            if (nextCascade) overviewCtrl?.destroy();
            void pullOnce();
          } else if (lastState && !lastState.hasConversation) {
            overviewCtrl?.sync({
              state: lastState,
              prefs: lastPrefs || lastState.preferences,
              failCount: effFail,
              composerRoot: composerRootEl,
            });
          } else if (lastState?.hasConversation) {
            receiptCtrl?.sync({
              state: lastState,
              prefs: lastPrefs || lastState.preferences,
              failCount: effFail,
              composerRoot: composerRootEl,
            });
          }
        }, 45);
      });
      mutationObs.observe(doc.body, { childList: true, subtree: true });
    }

    win.__tokenLensProbeTarget = () => {
      const targetRoot = composerRootEl || findComposerMountPoint(doc)?.composerRoot || doc;
      return {
        hasComposer: Boolean(findEditableComposerInput(targetRoot, doc)),
        cascadeId: extractCascadeIdFromDom(doc, win.location, composerRootEl) || lastCascadeId || null,
        focused: Boolean(doc.hasFocus?.()),
      };
    };
    win.__tokenLensInsertCompact = () => {
      const targetRoot = composerRootEl || findComposerMountPoint(doc)?.composerRoot || doc;
      return insertCompactIntoComposer(targetRoot, doc, win);
    };
    win.__tokenLensInlineDestroy = destroy;
    tryImmediateOverviewSync();
    void pullOnce();
  }

  root.__tokenLensInlineHelpers = {
    cleanModelText,
    extractCascadeIdFromLocation,
    isExcludedSelectorChain,
    computeCollapseFlags,
    computeQuotaResetProgress,
    computeQuotaRingDashoffset,
    isElementChainVisible,
    readComposerPlainText,
    findEditableComposerInput,
    fillComposerText,
    insertCompactIntoComposer,
    inspectAuxPaneState,
    activateTokenLensPane,
    findHostAuxPaneTrigger,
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
