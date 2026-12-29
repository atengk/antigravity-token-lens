/**
 * 空白新对话概览看板（New-Chat Overview Canvas）模块，通过非破坏式隐藏宿主原生欢迎页并挂载隔离 Shadow DOM 展示全配额组矩阵与全量周期用量。
 *
 * @author Ateng
 * @since 2026-12-01
 */

(function initTokenLensInlineOverview(root) {
  'use strict';

  const OVERVIEW_HOST_ID = 'tl-empty-overview-host';
  const HOST_LAYOUT_STYLE_ID = 'tl-empty-overview-host-style';
  const WELCOME_TEXT_RE =
    /(?:Welcome\s+back|Good\s+to\s+see\s+you|Hey\s+[^,!.?]{1,40}[,!]|Hi\s+[^,!.?]{1,40}[,!]|Good\s+(?:morning|afternoon|evening)|Where\s+should\s+we\s+pick\s+up|What(?:'s|\s+is|\s+should|\s+would|\s+are)\s+(?:next|we|you)|How\s+can\s+I\s+help|Ready\s+to\s+build|Let'?s\s+build|欢迎回来|开始新对话|有什么.*帮)/i;
  const WELCOME_ATTR_RE = /(?:welcome|empty[-_]?state|zero[-_]?state|home[-_]?greeting)/i;
  const ACTIVE_MSG_SELECTOR =
    '[data-message-id], [data-testid*="conversation-turn" i], [data-testid*="user-message" i], [data-testid*="assistant-message" i], [data-testid="agent-response"]';
  const EXCLUDED_CONTAINER_RE =
    /(?:sidebar|side-bar|activitybar|statusbar|panel|terminal|xterm|monaco-editor|quick-input|inline-edit|inline-chat)/i;
  const INTERACTIVE_SELECTOR = 'button, input, textarea, select, [role="button"], [contenteditable="true"]';

  const OVERVIEW_I18N = {
    'zh-CN': {
      accountFallback: 'Antigravity 账号',
      greetMorning: '早上好',
      greetNoon: '中午好',
      greetAfternoon: '下午好',
      greetEvening: '晚上好',
      greetIdle: '准备构建什么？',
      preChatPrefix: '预选',
      limitPrefix: '上限',
      srcOverride: '自定义',
      srcReference: '参考',
      wdOk: '巡检正常',
      wdPaused: '巡检暂停',
      wdStandby: '巡检待命',
      wdLsDown: 'LS 失联',
      bgRunning: '后台 {n} 运行中',
      openPanel: '面板 ↗',
      switchPanel: '切至面板 ↗',
      openSettingsTitle: '打开 Token Lens 内嵌状态栏设置',
      quotaTitle: '配额概览',
      quotaOfflineTitle: '配额服务暂未就绪（离线降级）',
      quotaOfflineDesc: '已按规则屏蔽过期历史余额，左侧本地用量账本不受影响。',
      currentGroupTag: '当前模型',
      win5h: '5h 窗口',
      winWeekly: '每周限额',
      idleFull: '满额待激活',
      resetIn: '后重置',
      burnDanger: '消耗 {rate}%/h · 约 {eta} 后耗尽（早于重置）',
      burnDepleted: '当前周期配额已耗尽',
      burnSafe: '消耗 {rate}%/h · 预计重置前安全',
      warnUsed: '已用 {pct}%',
      warnFast: '（节奏偏快）',
      usageTitle: '用量账本',
      periods: { day: '日', week: '周', month: '月', year: '年', all: '全部' },
      seriesTitle: {
        day: '近 14 日趋势（点击柱条下钻）',
        week: '近 12 周趋势（点击柱条下钻）',
        month: '近 12 月趋势（点击柱条下钻）',
        year: '历年趋势（点击柱条下钻）',
        allDay: '全期趋势（按活跃日 · 点击下钻）',
        allMonth: '全期趋势（按自然月 · 点击下钻）',
        allYear: '全期趋势（按自然年 · 点击下钻）',
      },
      resetDrill: '恢复总览',
      scopeAll: '全历史累计',
      scopeToday: '今日',
      kpiTotalSuffix: '总消耗',
      kpiTurns: '轮调用',
      kpiUncachedOutput: '未命中输入 / 输出',
      kpiOutputPrefix: '输出',
      kpiCacheHit: '缓存命中率',
      kpiSavedPrefix: '省下',
      modelsTitle: '模型分布 (Top 5)',
      modelsEmpty: '选定周期内暂无消耗记录。',
      footnote: '基于本地全量轨迹账本（含子代理，不含重试与缓存写入开销）。',
    },
    en: {
      accountFallback: 'Antigravity Account',
      greetMorning: 'Good morning',
      greetNoon: 'Good afternoon',
      greetAfternoon: 'Good afternoon',
      greetEvening: 'Good evening',
      greetIdle: 'What should we build today?',
      preChatPrefix: 'Model',
      limitPrefix: 'Limit',
      srcOverride: 'Custom',
      srcReference: 'Ref',
      wdOk: 'Watchdog OK',
      wdPaused: 'Watchdog Paused',
      wdStandby: 'Watchdog Standby',
      wdLsDown: 'LS Down',
      bgRunning: '{n} running',
      openPanel: 'Panel ↗',
      switchPanel: 'Switch Panel ↗',
      openSettingsTitle: 'Open Token Lens Inline Bar Settings',
      quotaTitle: 'Quota Overview',
      quotaOfflineTitle: 'Quota service unavailable (offline)',
      quotaOfflineDesc: 'Stale quota balances are hidden; local Usage Ledger remains available.',
      currentGroupTag: 'Selected',
      win5h: '5h Window',
      winWeekly: 'Weekly Limit',
      idleFull: 'Full · idle',
      resetIn: 'to reset',
      burnDanger: '{rate}%/h · depletes in ~{eta} (before reset)',
      burnDepleted: 'Quota depleted for current window',
      burnSafe: '{rate}%/h · safe before reset',
      warnUsed: '{pct}% used',
      warnFast: ' (fast pace)',
      usageTitle: 'Usage Ledger',
      periods: { day: 'Day', week: 'Week', month: 'Month', year: 'Year', all: 'All' },
      seriesTitle: {
        day: 'Last 14 Days (click bar to drill down)',
        week: 'Last 12 Weeks (click bar to drill down)',
        month: 'Last 12 Months (click bar to drill down)',
        year: 'Yearly Trend (click bar to drill down)',
        allDay: 'All-Time Trend (by active day · click to inspect)',
        allMonth: 'All-Time Trend (by month · click to inspect)',
        allYear: 'All-Time Trend (by year · click to inspect)',
      },
      resetDrill: 'Reset',
      scopeAll: 'All Time',
      scopeToday: 'Today',
      kpiTotalSuffix: 'Total',
      kpiTurns: 'turns',
      kpiUncachedOutput: 'Uncached In / Out',
      kpiOutputPrefix: 'Output',
      kpiCacheHit: 'Cache Hit',
      kpiSavedPrefix: 'Saved',
      modelsTitle: 'By Model Family (Top 5)',
      modelsEmpty: 'No usage recorded for this period.',
      footnote: 'Computed from persistent local ledger (includes subagents; excludes retry & cache-write overhead).',
    },
  };

  function isElementVisible(el) {
    if (!el) return false;
    if (el.style?.display === 'none') return false;
    if (typeof el.offsetParent !== 'undefined' && el.offsetParent !== null) return true;
    if (typeof el.getClientRects === 'function') return el.getClientRects().length > 0;
    return true;
  }

  function isExcludedNode(el) {
    let cur = el;
    for (let i = 0; i < 6 && cur; i++) {
      const id = String(cur.id || '');
      const cls = typeof cur.className === 'string' ? cur.className : '';
      const testId = cur.getAttribute?.('data-testid') || '';
      if (id === OVERVIEW_HOST_ID || EXCLUDED_CONTAINER_RE.test(`${cls} ${testId}`)) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function getRectSafe(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return null;
    try {
      const r = el.getBoundingClientRect();
      return r && Number.isFinite(r.width) && Number.isFinite(r.height) ? r : null;
    } catch {
      return null;
    }
  }

  function hasLogoMedia(el, hasLayoutMetrics) {
    const media = typeof el?.querySelectorAll === 'function' ? el.querySelectorAll('svg, img, canvas') : [];
    for (const node of media) {
      if (!hasLayoutMetrics) return true;
      const r = getRectSafe(node);
      if (r && r.width >= 20 && r.height >= 20) return true;
    }
    return false;
  }

  function isInteractiveSelf(el) {
    if (!el) return false;
    const tag = String(el.tagName || '').toUpperCase();
    if (/^(?:BUTTON|INPUT|TEXTAREA|SELECT|PRE)$/.test(tag)) return true;
    if (el.getAttribute?.('role') === 'button' || el.getAttribute?.('contenteditable') === 'true') return true;
    return false;
  }

  function isScrollOrFlexGrowContainer(el, win) {
    if (!el) return false;
    const cls = typeof el.className === 'string' ? el.className : '';
    if (/\b(?:flex-1|flex-auto|grow|overflow-y-auto|overflow-y-scroll)\b/.test(cls)) {
      return true;
    }
    try {
      const cs = win?.getComputedStyle?.(el);
      if (cs) {
        if (cs.overflowY === 'auto' || cs.overflowY === 'scroll') return true;
        if (Number(cs.flexGrow) > 0) return true;
      }
    } catch {
      // 忽略轻量 mock window
    }
    return false;
  }

  function isSafeWelcomeCandidate(el, composerDock, chatPane) {
    if (!el || el === chatPane || el === composerDock) return false;
    if (el.contains?.(composerDock) || composerDock?.contains?.(el)) return false;
    if (isExcludedNode(el)) return false;
    if (isInteractiveSelf(el)) return false;
    const text = String(el.textContent || '').replace(/\s+/g, ' ').trim();
    if (text.length > 260) return false;
    if (el.querySelector?.(ACTIVE_MSG_SELECTOR)) return false;
    if (el.querySelector?.(INTERACTIVE_SELECTOR) || el.querySelector?.('pre')) return false;
    return true;
  }

  function findChatContainerAndComposerDock(doc, composerRoot, win) {
    const winHeight = win?.innerHeight || doc.documentElement?.clientHeight || 900;
    let composerDock = composerRoot;
    let chatPane = null;
    let cur = composerRoot;

    for (let depth = 0; depth < 9 && cur && cur.parentElement; depth++) {
      const parent = cur.parentElement;
      if (parent === doc.body || parent === doc.documentElement) break;

      const curRect = getRectSafe(cur);
      const pRect = getRectSafe(parent);

      // 几何跳变守卫：若父级突然向左大幅扩展（吞入左侧边栏）或宽度剧增，说明 cur 已是右侧对话主区
      if (curRect && pRect) {
        const jumpedAcrossSidebar =
          (pRect.left < curRect.left - 100 && curRect.height >= winHeight * 0.45) ||
          (pRect.width > curRect.width + 180 && pRect.left < 60 && curRect.left >= 140 && curRect.height >= winHeight * 0.45);
        if (jumpedAcrossSidebar) break;
      } else {
        const pCls = typeof parent.className === 'string' ? parent.className : '';
        const hasExternalNav =
          Boolean(parent.querySelector?.('nav, [role="navigation"]')) &&
          !cur.querySelector?.('nav, [role="navigation"]') &&
          !pCls.includes('chat');
        if (hasExternalNav) break;
      }

      const siblings = [...(parent.children || [])].filter((c) => c !== cur && c.id !== OVERVIEW_HOST_ID);
      const isNonInteractiveWelcomeSibling = (sib) => {
        if (!isElementVisible(sib)) return false;
        if (sib.querySelector?.(INTERACTIVE_SELECTOR) || sib.querySelector?.(ACTIVE_MSG_SELECTOR)) return false;
        if (curRect && pRect) {
          const sRect = getRectSafe(sib);
          if (sRect) {
            return sRect.bottom <= curRect.top + 24 && sRect.height >= 44 && !(sRect.height < 56 && sRect.top < 72);
          }
        }
        const txt = String(sib.textContent || '').replace(/\s+/g, ' ').trim();
        return WELCOME_TEXT_RE.test(txt) || hasLogoMedia(sib, false);
      };

      const visibleUpperSibling = siblings.some((sib) => {
        if (!isElementVisible(sib)) return false;
        if (isNonInteractiveWelcomeSibling(sib)) return true;
        if (curRect && pRect) {
          const sRect = getRectSafe(sib);
          if (sRect) {
            return (
              pRect.height >= Math.max(360, winHeight * 0.45) &&
              sRect.bottom <= curRect.top + 24 &&
              sRect.height >= 44 &&
              !(sRect.height < 56 && sRect.top < 72)
            );
          }
        }
        return Boolean(sib.querySelector?.(ACTIVE_MSG_SELECTOR));
      });

      if (visibleUpperSibling) {
        composerDock = cur;
        chatPane = parent;
        break;
      }

      if (pRect && curRect) {
        if (pRect.height < Math.max(360, winHeight * 0.45)) {
          composerDock = parent;
          cur = parent;
          continue;
        }
        // 父级已达主区高度但仅有单个直接子包裹层，继续向上找包含上方区域的分叉容器
        cur = parent;
        continue;
      }

      if ((parent.children?.length || 0) >= 2 && !chatPane) {
        composerDock = cur;
        chatPane = parent;
      }
      cur = parent;
    }

    if (!chatPane) return null;
    return { chatPane, composerDock };
  }

  /**
   * 定位当前空白新对话中严格位于输入框外部上方的宿主原生欢迎区节点，不依赖固定英文文案或 SVG 标签形式。
   *
   * @param {Document} doc 文档对象
   * @param {Element|null} composerRoot 输入框根容器
   * @param {Window|null} [win=null] 窗口对象
   * @return {Element|null}
   */
  function findEmptyWelcomeTarget(doc, composerRoot, win = null) {
    if (!doc || !composerRoot) return null;
    const scope = findChatContainerAndComposerDock(doc, composerRoot, win || root);
    if (!scope) {
      root.__tokenLensOverviewDebug = { reason: 'no_chat_scope' };
      return null;
    }
    const { chatPane, composerDock } = scope;

    const outsideEls = [...(chatPane.querySelectorAll?.('*') || [])].filter(
      (el) => el.id !== OVERVIEW_HOST_ID && !composerDock.contains?.(el) && !el.contains?.(composerDock),
    );
    if (
      outsideEls.some(
        (el) =>
          el.getAttribute?.('data-message-id') !== null ||
          ACTIVE_MSG_SELECTOR.split(',').some((s) => el.matches?.(s.trim())),
      )
    ) {
      root.__tokenLensOverviewDebug = { reason: 'active_messages_detected' };
      return null;
    }
    if (chatPane.querySelector?.(ACTIVE_MSG_SELECTOR)) {
      const msgNode = chatPane.querySelector(ACTIVE_MSG_SELECTOR);
      if (msgNode && !composerDock.contains?.(msgNode)) {
        root.__tokenLensOverviewDebug = { reason: 'active_message_node' };
        return null;
      }
    }

    const composerRect = getRectSafe(composerDock);
    const hasLayoutMetrics = Boolean(composerRect);
    const winHeight = (win || root)?.innerHeight || doc.documentElement?.clientHeight || 900;
    const chatRect = getRectSafe(chatPane);

    const isStrictlyAboveComposer = (el) => {
      if (!composerRect) return true;
      const r = getRectSafe(el);
      if (!r) return true;
      return r.bottom <= composerRect.top + 24 && r.height >= 20;
    };

    const isTinyTopChrome = (el) => {
      const r = getRectSafe(el);
      if (!r) return false;
      return r.height < 56 && r.top < 72 && (Boolean(el.querySelector?.(INTERACTIVE_SELECTOR)) || r.width >= 320);
    };

    const activeWin = win || root;
    const isWideFullPaneWrapper = (el) => {
      const r = getRectSafe(el);
      if (!r) return false;
      return r.height >= winHeight * 0.45 && (!chatRect || r.width >= Math.min(780, chatRect.width * 0.85));
    };

    const isStructuralLayoutContainer = (el) => {
      if (!el || el === chatPane) return true;
      if (isWideFullPaneWrapper(el)) return true;
      return isScrollOrFlexGrowContainer(el, activeWin);
    };

    const promoteWelcomeWrapper = (seed) => {
      let node = seed;
      while (node && node.parentElement && node.parentElement !== chatPane) {
        const parent = node.parentElement;
        if (!isSafeWelcomeCandidate(parent, composerDock, chatPane)) break;
        if (!isStrictlyAboveComposer(parent)) break;
        if (isStructuralLayoutContainer(parent)) break;
        const pText = String(parent.textContent || '').replace(/\s+/g, ' ').trim();
        if (pText.length > 240) break;
        node = parent;
      }
      if (!isSafeWelcomeCandidate(node, composerDock, chatPane)) return null;
      if (!isStrictlyAboveComposer(node)) return null;
      if (isStructuralLayoutContainer(node)) return null;
      return node;
    };

    // 0. 优先精准匹配宿主原生 [data-testid="home-greeting"]（结合后续宿主 CSS 彻底防闪烁）
    const nativeGreeting = chatPane.querySelector?.('[data-testid="home-greeting"]');
    if (
      nativeGreeting &&
      nativeGreeting.id !== OVERVIEW_HOST_ID &&
      !composerDock.contains?.(nativeGreeting) &&
      !nativeGreeting.contains?.(composerDock) &&
      (nativeGreeting.getAttribute?.('data-tl-hidden-welcome') === '1' || isElementVisible(nativeGreeting)) &&
      isSafeWelcomeCandidate(nativeGreeting, composerDock, chatPane) &&
      isStrictlyAboveComposer(nativeGreeting) &&
      !isStructuralLayoutContainer(nativeGreeting)
    ) {
      const promoted = promoteWelcomeWrapper(nativeGreeting) || nativeGreeting;
      root.__tokenLensOverviewDebug = { reason: 'matched_home_greeting', tag: promoted.tagName };
      return promoted;
    }

    // 1. 几何结构优先：检查位于 composerDock 上方的直接子区块（优先面积最大的主画布区，不依赖文案或 SVG 形态）
    const upperDirectChildren = [...(chatPane.children || [])]
      .filter(
        (c) =>
          c !== composerDock &&
          c.id !== OVERVIEW_HOST_ID &&
          !c.contains?.(composerDock) &&
          isElementVisible(c) &&
          !isTinyTopChrome(c) &&
          isStrictlyAboveComposer(c),
      )
      .sort((a, b) => (getRectSafe(b)?.height || 0) - (getRectSafe(a)?.height || 0));

    for (const zone of upperDirectChildren) {
      if (zone.querySelector?.(ACTIVE_MSG_SELECTOR) || zone.querySelector?.('pre')) continue;
      // 即使 zone 外层存在其他附属按钮，仍向下钻取其中无交互控件的紧凑欢迎块
      const innerCandidates = [...(zone.querySelectorAll?.('*') || []), zone]
        .filter(
          (el) =>
            el.id !== OVERVIEW_HOST_ID &&
            isElementVisible(el) &&
            isSafeWelcomeCandidate(el, composerDock, chatPane) &&
            isStrictlyAboveComposer(el) &&
            !isStructuralLayoutContainer(el),
        )
        .reverse();

      for (const cand of innerCandidates) {
        const txt = String(cand.textContent || '').replace(/\s+/g, ' ').trim();
        const hasMedia = hasLogoMedia(cand, hasLayoutMetrics);
        if (hasMedia || txt.length >= 2) {
          const promoted = promoteWelcomeWrapper(cand);
          if (promoted) {
            root.__tokenLensOverviewDebug = { reason: 'matched_structural', tag: promoted.tagName };
            return promoted;
          }
        }
      }
      // 严禁在冷启动水合期将外层 flex-1 / 滚动区或空容器当作欢迎节点隐藏，以免破坏底部输入框撑底结构
      const zoneText = String(zone.textContent || '').replace(/\s+/g, ' ').trim();
      if (
        !isStructuralLayoutContainer(zone) &&
        isSafeWelcomeCandidate(zone, composerDock, chatPane) &&
        (hasLogoMedia(zone, hasLayoutMetrics) || zoneText.length >= 2)
      ) {
        root.__tokenLensOverviewDebug = { reason: 'matched_zone', tag: zone.tagName };
        return zone;
      }
    }

    // 2. 兜底：由内向外按文本/媒体/属性在非输入区节点中匹配
    const orderedEls = [...outsideEls].reverse();
    for (const el of orderedEls) {
      if (
        !isSafeWelcomeCandidate(el, composerDock, chatPane) ||
        !isElementVisible(el) ||
        !isStrictlyAboveComposer(el) ||
        isStructuralLayoutContainer(el)
      ) {
        continue;
      }
      const testId = el.getAttribute?.('data-testid') || '';
      const cls = typeof el.className === 'string' ? el.className : '';
      const txt = String(el.textContent || '').replace(/\s+/g, ' ').trim();
      if (
        WELCOME_ATTR_RE.test(`${testId} ${cls}`) ||
        (txt && txt.length <= 180 && WELCOME_TEXT_RE.test(txt)) ||
        (hasLogoMedia(el, hasLayoutMetrics) && txt.length <= 180)
      ) {
        const promoted = promoteWelcomeWrapper(el);
        if (promoted) {
          root.__tokenLensOverviewDebug = { reason: 'matched_fallback', tag: promoted.tagName };
          return promoted;
        }
      }
    }

    root.__tokenLensOverviewDebug = {
      reason: 'no_welcome_node',
      upperCount: upperDirectChildren.length,
      outsideCount: outsideEls.length,
    };
    return null;
  }

  /**
   * 收集与欢迎目标同层级的纯视觉/Logo 兄弟节点（避免宿主将 Logo 与问候语拆开时残留孤立 Logo）。
   *
   * @param {Element} targetEl 已识别的欢迎目标节点
   * @param {Element|null} composerRoot 输入框根容器
   * @param {Document} doc 文档对象
   * @param {Window|null} win 窗口对象
   * @return {Element[]}
   */
  function collectSiblingWelcomeNodes(targetEl, composerRoot, doc, win) {
    if (!targetEl || !targetEl.parentElement) return [];
    const mountParent = targetEl.parentElement;
    const winHeight = (win || root)?.innerHeight || doc?.documentElement?.clientHeight || 900;
    const scope = composerRoot ? findChatContainerAndComposerDock(doc, composerRoot, win || root) : null;
    const composerDock = scope?.composerDock || composerRoot;
    const composerRect = getRectSafe(composerDock);
    const out = [targetEl];

    for (const sib of mountParent.children || []) {
      if (sib === targetEl || sib.id === OVERVIEW_HOST_ID) continue;
      if (composerDock && (sib === composerDock || sib.contains?.(composerDock) || composerDock.contains?.(sib))) continue;
      // 保留已由本插件打标隐藏的兄弟（如分离 Logo），防止下一轮轮询因 display:none 被踢出导致显隐震荡
      const alreadyHiddenByUs = sib.getAttribute?.('data-tl-hidden-welcome') === '1';
      if ((!alreadyHiddenByUs && !isElementVisible(sib)) || isExcludedNode(sib) || isInteractiveSelf(sib)) continue;
      if (isScrollOrFlexGrowContainer(sib, win || root)) continue;
      if (sib.querySelector?.(INTERACTIVE_SELECTOR) || sib.querySelector?.(ACTIVE_MSG_SELECTOR) || sib.querySelector?.('pre')) {
        continue;
      }
      const r = getRectSafe(sib);
      if (r && r.height > 0) {
        if (r.height < 56 && r.top < 72 && r.width >= 320) continue;
        if (composerRect && r.bottom > composerRect.top + 24) continue;
        if (r.height > Math.max(320, winHeight * 0.42)) continue;
      }
      const txt = String(sib.textContent || '').replace(/\s+/g, ' ').trim();
      // 仅隐藏真正承载问候文案或 Logo 媒体的兄弟节点，避免误藏布局用空白占位 spacer
      if (txt.length <= 160 && (txt.length > 0 || hasLogoMedia(sib, false))) {
        out.push(sib);
      }
    }
    return out;
  }

  const HOST_LAYOUT_CSS = `
    html[data-tl-home-prehide="1"] .agy-home .home-greeting-mark,
    html[data-tl-home-prehide="1"] .agy-home .home-greeting-title,
    html[data-tl-home-prehide="1"] .agy-home [data-testid="home-greeting"],
    html[data-tl-home-prehide="1"] .agy-home > div > div:first-child:not(:has(textarea, input, button, [contenteditable="true"])) { opacity: 0 !important; pointer-events: none !important; }
    html[data-tl-home-overview="1"] [data-tl-hidden-welcome="1"] { display: none !important; }
    html[data-tl-home-overview="1"] .agy-home .home-greeting-mark,
    html[data-tl-home-overview="1"] .agy-home .home-greeting-title,
    html[data-tl-home-overview="1"] .agy-home [data-testid="home-greeting"] > svg { display: none !important; }
    html[data-tl-home-overview="1"] [data-tl-ov-widen="1"] { width: 100% !important; max-width: none !important; min-width: 0 !important; align-self: stretch !important; box-sizing: border-box !important; }
    html[data-tl-home-overview="1"] [data-tl-ov-spacer="1"] { display: none !important; }
    html[data-tl-home-overview="1"] [data-tl-ov-scroller="1"] { justify-content: flex-start !important; padding-top: 24px !important; padding-bottom: 24px !important; box-sizing: border-box !important; }
    html[data-tl-home-overview="1"] [data-tl-ov-scroller="1"]::before { content: "" !important; display: block !important; flex: 1 1 0 !important; max-height: 72px !important; min-height: 0 !important; pointer-events: none !important; }
    html[data-tl-home-overview="1"] [data-tl-ov-scroller="1"]::after { content: "" !important; display: block !important; flex: 1.6 1 0 !important; min-height: 0 !important; pointer-events: none !important; }
    html[data-tl-home-overview="1"] [data-tl-upper-zone="1"] { justify-content: flex-start !important; min-height: 0 !important; overflow-y: auto !important; padding-top: 24px !important; padding-bottom: var(--tl-ov-pad-bottom, 24px) !important; box-sizing: border-box !important; }
    html[data-tl-home-overview="1"] [data-tl-upper-zone="1"]:not([data-tl-ov-flow="1"])::before { content: "" !important; display: block !important; flex: 1 1 0 !important; max-height: 72px !important; min-height: 0 !important; pointer-events: none !important; }
    html[data-tl-home-overview="1"] [data-tl-upper-zone="1"]:not([data-tl-ov-flow="1"])::after { content: "" !important; display: block !important; flex: 1.6 1 0 !important; min-height: 0 !important; pointer-events: none !important; }
    html[data-tl-home-overview="1"] [data-tl-upper-zone="1"][data-tl-ov-flow="1"] { flex-shrink: 0 !important; min-height: auto !important; overflow: visible !important; overflow-y: visible !important; margin-top: 0 !important; padding-top: 0 !important; padding-bottom: 0 !important; }
    html[data-tl-home-overview="1"] [data-tl-ov-flow="1"] > #tl-empty-overview-host { margin-bottom: 0 !important; }
  `;

  const ensureStyleTag = (doc) => {
    const targetHead = doc.head || (doc.documentElement && doc.documentElement !== doc.body ? doc.documentElement : null);
    if (!targetHead) return;
    const existing = doc.getElementById?.(HOST_LAYOUT_STYLE_ID);
    if (existing) {
      if (existing.textContent !== HOST_LAYOUT_CSS) {
        existing.textContent = HOST_LAYOUT_CSS;
      }
      return;
    }
    const st = doc.createElement('style');
    st.id = HOST_LAYOUT_STYLE_ID;
    st.textContent = HOST_LAYOUT_CSS;
    targetHead.appendChild(st);
  };

  function setPrehide(doc, active) {
    try {
      if (!doc) return;
      if (active) {
        doc.documentElement?.setAttribute?.('data-tl-home-prehide', '1');
        ensureStyleTag(doc);
      } else {
        doc.documentElement?.removeAttribute?.('data-tl-home-prehide');
      }
    } catch {
      // 忽略轻量 mock document
    }
  }

  function buildTimeGreeting(dict, name, winObj) {
    const h = (typeof winObj?.Date === 'function' ? new winObj.Date() : new Date()).getHours();
    const salutation =
      h >= 5 && h < 12
        ? dict.greetMorning
        : h >= 12 && h < 14
          ? dict.greetNoon
          : h >= 14 && h < 19
            ? dict.greetAfternoon
            : dict.greetEvening;
    if (name) {
      return dict.greetMorning === '早上好' ? `${salutation}，${name}` : `${salutation}, ${name}`;
    }
    return dict.greetMorning === '早上好' ? `${salutation}，${dict.greetIdle}` : `${salutation}. ${dict.greetIdle}`;
  }

  function getModelSwatchColor(modelName, isDark) {
    const s = String(modelName || '').toLowerCase();
    if (/gemini|palm|bard/.test(s)) return isDark ? '#60a5fa' : '#2563eb';
    if (/claude|anthropic|opus|sonnet|haiku/.test(s)) return isDark ? '#f59e0b' : '#d97706';
    if (/gpt|openai|codex|chatgpt|\bo[134](?:-|\b)/.test(s)) return isDark ? '#818cf8' : '#4f46e5';
    if (/deepseek/.test(s)) return isDark ? '#34d399' : '#059669';
    const fallback = isDark
      ? ['#38bdf8', '#a78bfa', '#2dd4bf', '#fb7185']
      : ['#0284c7', '#7c3aed', '#0d9488', '#e11d48'];
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return fallback[h % fallback.length];
  }

  function formatSeriesTitle(usage, dict) {
    if (!usage) return dict.seriesTitle.day;
    if (usage.period === 'all') {
      if (usage.seriesPeriod === 'day') return dict.seriesTitle.allDay;
      if (usage.seriesPeriod === 'year') return dict.seriesTitle.allYear;
      return dict.seriesTitle.allMonth;
    }
    return dict.seriesTitle[usage.period] || dict.seriesTitle.day;
  }

  function formatScopeLabel(usage, dict) {
    if (!usage) return dict.scopeToday;
    if (usage.period === 'all' && !usage.isDrilledDown) return dict.scopeAll;
    if (usage.period === 'day' && !usage.isDrilledDown) return dict.scopeToday;
    return usage.selectedKey || dict.scopeToday;
  }

  const OVERVIEW_SHADOW_CSS = `
    :host {
      display: block;
      align-self: stretch;
      width: 100%;
      flex: 0 0 auto;
      margin: 0 auto;
      padding: 0 16px;
      box-sizing: border-box;
      font-family: var(--font-family, "Inter", "Google Sans Flex", "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif);
      -webkit-font-smoothing: antialiased;
    }
    * { box-sizing: border-box; }
    @keyframes ovEnter {
      from { opacity: 0; transform: translateY(4px); }
      to { opacity: 1; transform: translateY(0); }
    }
    .ov-root {
      width: 100%;
      max-width: var(--ov-max-w, 820px);
      margin: 0 auto;
      --ov-bg-elev: #ffffff;
      --ov-soft: rgba(15, 23, 42, 0.032);
      --ov-soft-hover: rgba(15, 23, 42, 0.055);
      --ov-fg: #18181b;
      --ov-fg-2: #3f3f46;
      --ov-muted: #71717a;
      --ov-border: rgba(15, 23, 42, 0.085);
      --ov-divider: rgba(15, 23, 42, 0.068);
      --ov-track: rgba(15, 23, 42, 0.085);
      --ov-bar-muted: rgba(15, 23, 42, 0.14);
      --ov-bar-hover: rgba(15, 23, 42, 0.28);
      --ov-primary: var(--primary, #2563eb);
      --ov-primary-soft: color-mix(in srgb, var(--ov-primary) 10%, transparent);
      --ov-ok: #10b981;
      --ov-idle: #94a3b8;
      --ov-warn: #d97706;
      --ov-crit: #dc2626;
      display: flex;
      flex-direction: column;
      gap: 20px;
      padding: 6px 4px;
      color: var(--ov-fg);
      font-size: 13.5px;
      line-height: 1.5;
      font-variant-numeric: tabular-nums;
      user-select: none;
      animation: ovEnter 0.14s ease-out both;
    }
    .ov-root[data-theme="dark"] {
      --ov-bg-elev: #1e222d;
      --ov-soft: rgba(255, 255, 255, 0.04);
      --ov-soft-hover: rgba(255, 255, 255, 0.07);
      --ov-fg: #f1f5f9;
      --ov-fg-2: #cbd5e1;
      --ov-muted: #8b95a7;
      --ov-border: rgba(255, 255, 255, 0.09);
      --ov-divider: rgba(255, 255, 255, 0.068);
      --ov-track: rgba(255, 255, 255, 0.095);
      --ov-bar-muted: rgba(255, 255, 255, 0.16);
      --ov-bar-hover: rgba(255, 255, 255, 0.30);
      --ov-primary: var(--primary, #60a5fa);
      --ov-primary-soft: color-mix(in srgb, var(--ov-primary) 16%, transparent);
      --ov-ok: #34d399;
      --ov-idle: #64748b;
      --ov-warn: #f59e0b;
      --ov-crit: #f87171;
    }
    .hidden { display: none !important; }
    .ov-top {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 14px;
      padding-bottom: 13px;
      border-bottom: 1px solid var(--ov-divider);
      flex-wrap: wrap;
    }
    .ov-top-left {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 0;
    }
    .ov-greet-title {
      font-family: inherit;
      font-size: 25px;
      font-weight: 550;
      line-height: 32px;
      letter-spacing: -0.022em;
      color: var(--ov-fg);
    }
    .ov-acct-row {
      display: flex;
      align-items: center;
      gap: 7px;
      flex-wrap: wrap;
      font-size: 12px;
      color: var(--ov-muted);
    }
    .ov-acct-tier { color: var(--ov-fg-2); font-weight: 550; }
    .ov-meta-right {
      display: flex;
      align-items: center;
      gap: 9px;
      flex-wrap: wrap;
      font-size: 12px;
      color: var(--ov-muted);
    }
    .ov-status-item {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      color: var(--ov-muted);
      white-space: nowrap;
      max-width: 260px;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ov-status-item strong { color: var(--ov-fg-2); font-weight: 550; }
    .ov-status-item.is-crit { color: var(--ov-crit); font-weight: 550; }
    .ov-status-item.is-running {
      padding: 1px 8px;
      border-radius: 999px;
      background: var(--ov-primary-soft);
      color: var(--ov-primary);
      font-weight: 550;
    }
    .ov-meta-sep {
      width: 3px;
      height: 3px;
      border-radius: 50%;
      background: var(--ov-bar-hover);
      flex-shrink: 0;
    }
    .ov-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: currentColor;
      flex-shrink: 0;
    }
    .ov-dot.is-ok { background: var(--ov-ok); }
    .ov-open-btn {
      border: 0;
      padding: 2px 7px;
      border-radius: 6px;
      background: transparent;
      color: var(--ov-muted);
      font-size: 11.5px;
      font-weight: 550;
      cursor: pointer;
      font-family: inherit;
      white-space: nowrap;
      transition: color 0.14s ease, background 0.14s ease;
    }
    .ov-open-btn:hover {
      color: var(--ov-fg);
      background: var(--ov-soft-hover);
    }
    .ov-editorial-grid {
      display: grid;
      grid-template-columns: minmax(0, 1.24fr) minmax(0, 0.96fr);
      gap: 30px;
      align-items: start;
    }
    .ov-root.is-narrow .ov-top {
      flex-direction: column;
      align-items: flex-start;
      gap: 6px;
    }
    .ov-root.is-narrow .ov-editorial-grid {
      grid-template-columns: 1fr;
      gap: 18px;
    }
    .ov-col {
      display: flex;
      flex-direction: column;
      gap: 13px;
      min-width: 0;
    }
    .ov-sec-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      min-height: 26px;
    }
    .ov-sec-title-wrap {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }
    .ov-sec-title { font-size: 13.5px; font-weight: 600; color: var(--ov-fg-2); }
    .ov-sec-sub { font-size: 12px; color: var(--ov-muted); white-space: nowrap; }
    .ov-periods {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      background: var(--ov-soft);
      border: 1px solid var(--ov-border);
      border-radius: 999px;
      padding: 2px;
    }
    .ov-period-btn {
      border: 0;
      background: transparent;
      color: var(--ov-muted);
      font-size: 11.5px;
      font-weight: 500;
      padding: 2.5px 9px;
      border-radius: 999px;
      cursor: pointer;
      font-family: inherit;
      transition: color 0.14s ease, background 0.14s ease;
    }
    .ov-period-btn:hover { color: var(--ov-fg); }
    .ov-period-btn.is-active {
      background: var(--ov-bg-elev);
      color: var(--ov-fg);
      font-weight: 600;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
    }
    .ov-kpi-strip {
      display: flex;
      gap: 28px;
      flex-wrap: wrap;
      padding: 2px 0;
    }
    .ov-kpi {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }
    .ov-kpi-num { font-size: 22px; font-weight: 650; color: var(--ov-fg); letter-spacing: -0.02em; }
    .ov-kpi-num.is-accent { color: var(--ov-primary); }
    .ov-kpi-lbl { font-size: 11.5px; color: var(--ov-muted); white-space: nowrap; }
    .ov-soft-panel {
      background: var(--ov-soft);
      border: 1px solid var(--ov-border);
      border-radius: 13px;
      padding: 15px 17px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .ov-chart-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 11px;
      color: var(--ov-muted);
    }
    .ov-reset-btn {
      border: 0;
      background: transparent;
      color: var(--ov-primary);
      font-size: 11px;
      font-weight: 550;
      cursor: pointer;
      padding: 0;
      font-family: inherit;
    }
    .ov-bars {
      display: flex;
      align-items: flex-end;
      gap: 5px;
      height: 88px;
      padding-top: 2px;
      background-image: repeating-linear-gradient(
        to bottom,
        transparent 0,
        transparent 25px,
        var(--ov-divider) 25px,
        var(--ov-divider) 26px
      );
    }
    .ov-bar-btn {
      flex: 1;
      min-width: 0;
      border: 0;
      background: transparent;
      padding: 0;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: flex-end;
      gap: 5px;
      height: 100%;
    }
    .ov-bar-col {
      width: 100%;
      max-width: 24px;
      border-radius: 3.5px 3.5px 1.5px 1.5px;
      background: var(--ov-bar-muted);
      transition: background 0.14s ease, height 0.2s ease;
    }
    .ov-bar-btn:hover .ov-bar-col { background: var(--ov-bar-hover); }
    .ov-bar-btn.is-active .ov-bar-col { background: var(--ov-primary); }
    .ov-bar-lbl { font-size: 10px; color: var(--ov-muted); line-height: 1; white-space: nowrap; }
    .ov-bar-btn.is-active .ov-bar-lbl { color: var(--ov-primary); font-weight: 600; }
    .ov-models {
      display: flex;
      flex-direction: column;
      gap: 7px;
      padding-top: 9px;
      border-top: 1px solid var(--ov-divider);
    }
    .ov-models-head {
      display: flex;
      justify-content: space-between;
      font-size: 11px;
      color: var(--ov-muted);
      font-weight: 500;
    }
    .ov-model-row { display: flex; flex-direction: column; gap: 4px; }
    .ov-model-line {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 12px;
      gap: 8px;
    }
    .ov-model-left {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
    }
    .ov-model-swatch {
      width: 8px;
      height: 8px;
      border-radius: 2px;
      flex-shrink: 0;
    }
    .ov-model-name { color: var(--ov-fg-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 500; }
    .ov-model-stat { color: var(--ov-muted); font-size: 11.5px; flex-shrink: 0; }
    .ov-mini-track { height: 3px; border-radius: 999px; background: var(--ov-track); overflow: hidden; }
    .ov-mini-fill { height: 100%; border-radius: 999px; opacity: 0.72; }
    .ov-qgroups { display: flex; flex-direction: column; gap: 13px; }
    .ov-qgroup {
      position: relative;
      overflow: hidden;
      background: var(--ov-soft);
      border: 1px solid var(--ov-border);
      border-radius: 13px;
      padding: 14px 16px;
      display: flex;
      flex-direction: column;
      gap: 9px;
    }
    .ov-qgroup.is-selected {
      border-color: color-mix(in srgb, var(--ov-primary) 28%, var(--ov-border));
    }
    .ov-qgroup.is-selected::before {
      content: "";
      position: absolute;
      left: 0;
      top: 10px;
      bottom: 10px;
      width: 3px;
      border-radius: 0 3px 3px 0;
      background: var(--ov-primary);
    }
    .ov-qgroup-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      min-width: 0;
    }
    .ov-qgroup-name {
      font-size: 13.5px;
      font-weight: 600;
      color: var(--ov-fg);
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }
    .ov-active-tag {
      font-size: 10.5px;
      padding: 1px 6px;
      border-radius: 999px;
      background: var(--ov-primary-soft);
      color: var(--ov-primary);
      font-weight: 550;
    }
    .ov-qgroup-models {
      font-size: 11px;
      color: var(--ov-muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
      text-align: right;
    }
    .ov-bucket { display: flex; flex-direction: column; gap: 5px; }
    .ov-bucket-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 12.5px;
    }
    .ov-bucket-lbl { color: var(--ov-fg-2); font-weight: 450; }
    .ov-bucket-val { color: var(--ov-muted); display: flex; align-items: center; gap: 5px; font-size: 11.5px; }
    .ov-pct { font-weight: 600; color: var(--ov-fg); }
    .ov-pct.is-warn { color: var(--ov-warn); }
    .ov-pct.is-critical { color: var(--ov-crit); }
    .ov-track {
      height: 5.5px;
      border-radius: 999px;
      background: var(--ov-track);
      overflow: hidden;
    }
    .ov-fill { height: 100%; border-radius: 999px; background: var(--ov-ok); transition: width 0.25s ease; }
    .ov-fill.is-idle { background: var(--ov-idle); opacity: 0.65; }
    .ov-fill.is-warn { background: var(--ov-warn); }
    .ov-fill.is-critical { background: var(--ov-crit); }
    .ov-burn {
      font-size: 10.5px;
      line-height: 1.35;
      padding: 1px 0 1px 7px;
      border-left: 2px solid var(--ov-warn);
      display: block;
    }
    .ov-burn.is-warn { color: var(--ov-warn); border-left-color: var(--ov-warn); }
    .ov-burn.is-critical { color: var(--ov-crit); border-left-color: var(--ov-crit); font-weight: 550; }
    .ov-offline {
      padding: 20px 14px;
      border-radius: 12px;
      background: var(--ov-soft);
      text-align: center;
      color: var(--ov-muted);
      font-size: 11.5px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .ov-footnote { font-size: 10.5px; color: var(--ov-muted); opacity: 0.85; padding-top: 2px; }
  `;

  function createOverviewController({
    doc,
    win,
    detectTheme,
    formatCountdown,
    findHostAuxPaneTrigger,
    auxPaneCtrl = null,
    onQueryChange,
  }) {
    let hostEl = null;
    let shadowRoot = null;
    let rootWrap = null;
    let resizeObs = null;
    let countdownTimer = null;
    let countdownTargets = [];
    let hiddenWelcomes = [];
    let activePeriod = 'day';
    let activeTargetKey = null;
    let lastRenderKey = '';
    let lastComposerWidth = 0;
    let upperZoneEl = null;
    let hostScrollerEl = null;
    let hiddenSpacers = [];
    let widenedEls = [];

    const el = (tag, className, text) => {
      const node = doc.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined && text !== null) node.textContent = String(text);
      return node;
    };

    const ensureHostLayoutStyle = (active) => {
      try {
        if (active) {
          doc.documentElement?.removeAttribute?.('data-tl-home-prehide');
          doc.documentElement?.setAttribute?.('data-tl-home-overview', '1');
          ensureStyleTag(doc);
        } else {
          doc.documentElement?.removeAttribute?.('data-tl-home-overview');
        }
      } catch {
        // 兼容轻量 mock document
      }
    };

    const stopCountdown = () => {
      if (countdownTimer) {
        win.clearInterval(countdownTimer);
        countdownTimer = null;
      }
      countdownTargets = [];
    };

    const updateCountdowns = () => {
      for (const item of countdownTargets) {
        const b = item.bucket;
        const dict = item.dict;
        const cd = b.isIdleFull ? dict.idleFull : formatCountdown(b.resetTime, b.resetsInSec);
        item.span.textContent = cd ? (b.isIdleFull ? cd : `${cd} ${dict.resetIn}`) : '';
      }
    };

    const restoreWelcome = () => {
      if (hiddenWelcomes.length === 0) return;
      for (const entry of hiddenWelcomes) {
        const { el: wEl, prevDisplay, prevPriority } = entry;
        try {
          if (prevDisplay) wEl.style.setProperty('display', prevDisplay, prevPriority || '');
          else wEl.style.removeProperty('display');
          wEl.removeAttribute('data-tl-hidden-welcome');
        } catch {
          // 忽略宿主已卸载节点的样式恢复异常
        }
      }
      hiddenWelcomes = [];
    };

    const hideWelcomeNodes = (nodes) => {
      const sameSet =
        nodes.length === hiddenWelcomes.length &&
        nodes.every((n, i) => hiddenWelcomes[i]?.el === n);
      if (sameSet) {
        // 防御宿主重渲染覆盖行内 style
        for (const entry of hiddenWelcomes) {
          if (entry.el.style.getPropertyValue('display') !== 'none') {
            entry.el.style.setProperty('display', 'none', 'important');
          }
        }
        return;
      }
      restoreWelcome();
      hiddenWelcomes = nodes.map((node) => {
        const record = {
          el: node,
          prevDisplay: node.style.getPropertyValue('display') || '',
          prevPriority: node.style.getPropertyPriority('display') || '',
        };
        node.style.setProperty('display', 'none', 'important');
        node.setAttribute('data-tl-hidden-welcome', '1');
        return record;
      });
    };

    const clearWidenedEls = () => {
      for (const node of widenedEls) {
        try {
          node.removeAttribute?.('data-tl-ov-widen');
        } catch {
          // 忽略已卸载节点
        }
      }
      widenedEls = [];
    };

    const clearHostScroller = () => {
      try {
        hostScrollerEl?.removeAttribute?.('data-tl-ov-scroller');
      } catch {
        // 忽略已卸载节点
      }
      hostScrollerEl = null;
    };

    const clearHiddenSpacers = () => {
      for (const node of hiddenSpacers) {
        try {
          node.removeAttribute?.('data-tl-ov-spacer');
        } catch {
          // 忽略已卸载节点
        }
      }
      hiddenSpacers = [];
    };

    const clearHostScrollerAndSpacers = () => {
      clearHostScroller();
      clearHiddenSpacers();
    };

    const isEmptySpacerSibling = (sib, excludeEl, composerDock) => {
      if (!sib || sib === excludeEl || sib.id === OVERVIEW_HOST_ID) return false;
      if (sib.getAttribute?.('data-tl-hidden-welcome') === '1') return false;
      if (excludeEl && sib.contains?.(excludeEl)) return false;
      if (composerDock && (sib === composerDock || sib.contains?.(composerDock) || composerDock.contains?.(sib))) {
        return false;
      }
      if (isExcludedNode(sib) || isInteractiveSelf(sib)) return false;
      const role = String(sib.getAttribute?.('role') || '').toLowerCase();
      if (sib.getAttribute?.('aria-live') || role === 'status' || role === 'alert') return false;
      const tag = String(sib.tagName || '').toUpperCase();
      if (/^(?:SVG|IMG|CANVAS|VIDEO|IFRAME)$/.test(tag)) return false;
      if (
        sib.querySelector?.(INTERACTIVE_SELECTOR) ||
        sib.querySelector?.(ACTIVE_MSG_SELECTOR) ||
        sib.querySelector?.('svg, img, canvas, video, iframe, pre')
      ) {
        return false;
      }
      return String(sib.textContent || '').trim() === '';
    };

    const syncEmptySpacers = (container, excludeEl, composerDock) => {
      if (!container) {
        clearHiddenSpacers();
        return;
      }
      const prevSet = new Set(hiddenSpacers);
      const nextSpacers = [];
      for (const sib of container.children || []) {
        const alreadyMarked = prevSet.has(sib) || sib.getAttribute?.('data-tl-ov-spacer') === '1';
        if (alreadyMarked || isEmptySpacerSibling(sib, excludeEl, composerDock)) {
          nextSpacers.push(sib);
        }
      }
      const nextSet = new Set(nextSpacers);
      for (const oldNode of prevSet) {
        if (!nextSet.has(oldNode)) {
          oldNode.removeAttribute?.('data-tl-ov-spacer');
        }
      }
      for (const node of nextSpacers) {
        if (node.getAttribute?.('data-tl-ov-spacer') !== '1') {
          node.setAttribute?.('data-tl-ov-spacer', '1');
        }
      }
      hiddenSpacers = nextSpacers;
    };

    const syncHostScrollerAndSpacers = (scroller, excludeEl, composerDock) => {
      if (!scroller) {
        clearHostScrollerAndSpacers();
        return;
      }
      if (hostScrollerEl && hostScrollerEl !== scroller) {
        clearHostScroller();
      }
      if (scroller.getAttribute?.('data-tl-ov-scroller') !== '1') {
        scroller.setAttribute?.('data-tl-ov-scroller', '1');
      }
      hostScrollerEl = scroller;
      syncEmptySpacers(scroller, excludeEl, composerDock);
    };

    const syncWidenedAndClearance = (mountParent, composerDock, chatPane, targetW, isHostOwnScroller = false) => {
      const prevSet = new Set(widenedEls);
      const nextWidened = [];
      let cur = mountParent;
      const chatRect = getRectSafe(chatPane);
      const minComfortW = Math.min(targetW + 32, chatRect?.width ? chatRect.width - 16 : targetW + 32);

      // 沿挂点向上解除宿主窄列 max-width 约束（包含作为直接父层的 chatPane 自身若被限宽，但不触碰含 composerDock 以外的根壳层）
      for (let d = 0; d < 6 && cur && cur !== doc.body && cur !== doc.documentElement; d++) {
        if (composerDock && (cur === composerDock || cur.contains?.(composerDock))) break;
        const alreadyWidened = prevSet.has(cur) || cur.getAttribute?.('data-tl-ov-widen') === '1';
        const r = getRectSafe(cur);
        const maxWVal = (() => {
          try {
            return win?.getComputedStyle?.(cur)?.maxWidth || '';
          } catch {
            return '';
          }
        })();
        const hasMaxCap = Boolean(maxWVal && maxWVal !== 'none' && maxWVal !== '100%');
        const tooNarrow = Boolean(r && r.width > 0 && r.width < minComfortW - 2);
        // 保留已拓宽节点，避免拓宽后 width 达标导致下一轮误撤回引发显隐宽窄震荡
        if (alreadyWidened || hasMaxCap || tooNarrow) {
          nextWidened.push(cur);
        }
        if (cur === chatPane) break;
        cur = cur.parentElement;
      }

      const nextSet = new Set(nextWidened);
      for (const oldEl of prevSet) {
        if (!nextSet.has(oldEl)) {
          oldEl.removeAttribute?.('data-tl-ov-widen');
        }
      }
      for (const node of nextWidened) {
        if (node.getAttribute?.('data-tl-ov-widen') !== '1') {
          node.setAttribute?.('data-tl-ov-widen', '1');
        }
      }
      widenedEls = nextWidened;

      if (upperZoneEl) {
        const uRect = getRectSafe(upperZoneEl);
        const cRect = getRectSafe(composerDock);
        // 仅当上方区域底边真实压入底部输入框上方（> 4px）时视为悬浮重叠，避免将紧邻 Flex 兄弟误判为重叠
        const hasOverlap = Boolean(uRect && cRect && uRect.bottom > cRect.top + 4);
        const hostScroller = upperZoneEl.parentElement;
        const hostScrollerCs = (() => {
          try {
            return hostScroller && hostScroller !== doc.body && hostScroller !== doc.documentElement
              ? win?.getComputedStyle?.(hostScroller)
              : null;
          } catch {
            return null;
          }
        })();
        // 当宿主外层已自带独立竖向滚动容器且未与底部输入框重叠时，禁用嵌套滚动并收起宿主顶部空白占位，交由外层滚动区统一偏上光学居中
        const isHostedFlow = Boolean(
          !hasOverlap &&
            hostScroller &&
            (!composerDock || !hostScroller.contains?.(composerDock)) &&
            hostScrollerCs &&
            (hostScrollerCs.overflowY === 'auto' || hostScrollerCs.overflowY === 'scroll'),
        );
        if (isHostedFlow) {
          if (upperZoneEl.getAttribute?.('data-tl-ov-flow') !== '1') {
            upperZoneEl.setAttribute?.('data-tl-ov-flow', '1');
          }
          upperZoneEl.style?.removeProperty?.('--tl-ov-pad-bottom');
          syncHostScrollerAndSpacers(hostScroller, upperZoneEl, composerDock);
        } else {
          upperZoneEl.removeAttribute?.('data-tl-ov-flow');
          clearHostScroller();
          syncEmptySpacers(upperZoneEl, hostEl, composerDock);
          // 若宿主将输入框绝对/悬浮定位叠加在欢迎区下方，按实测重叠高度留出底部安全间距
          if (hasOverlap) {
            const padBottom = Math.round(Math.max(32, uRect.bottom - cRect.top + 28));
            upperZoneEl.style?.setProperty?.('--tl-ov-pad-bottom', `${padBottom}px`);
          } else {
            upperZoneEl.style?.removeProperty?.('--tl-ov-pad-bottom');
          }
        }
      } else if (isHostOwnScroller && mountParent && (!composerDock || !mountParent.contains?.(composerDock))) {
        const mRect = getRectSafe(mountParent);
        const cRect = getRectSafe(composerDock);
        const hasOverlap = Boolean(mRect && cRect && mRect.bottom > cRect.top + 4);
        if (!hasOverlap) {
          syncHostScrollerAndSpacers(mountParent, hostEl, composerDock);
        } else {
          clearHostScrollerAndSpacers();
        }
      } else {
        clearHostScrollerAndSpacers();
      }
    };

    const unmount = () => {
      ensureHostLayoutStyle(false);
      clearWidenedEls();
      clearHostScrollerAndSpacers();
      upperZoneEl?.style?.removeProperty?.('--tl-ov-pad-bottom');
      upperZoneEl?.removeAttribute?.('data-tl-ov-flow');
      upperZoneEl?.removeAttribute?.('data-tl-upper-zone');
      upperZoneEl = null;
      stopCountdown();
      resizeObs?.disconnect();
      resizeObs = null;
      lastRenderKey = '';
      lastComposerWidth = 0;
      hostEl?.remove();
      restoreWelcome();
    };

    const ensureMounted = (composerRoot) => {
      const cachedPrimary = hiddenWelcomes[0]?.el || null;
      const canReuseCached = Boolean(
        cachedPrimary && doc.contains(cachedPrimary) && !isScrollOrFlexGrowContainer(cachedPrimary, win || root),
      );
      const primaryEl = canReuseCached ? cachedPrimary : findEmptyWelcomeTarget(doc, composerRoot, win);
      if (!primaryEl || !primaryEl.parentElement) {
        unmount();
        return false;
      }

      const mountParent = primaryEl.parentElement;
      ensureHostLayoutStyle(true);
      const rawHide = collectSiblingWelcomeNodes(primaryEl, composerRoot, doc, win);
      // 严禁隐藏挂载父容器或其祖先，确保宿主 CSS/JS 均不会连带遮蔽画布容器
      const safeToHide = (rawHide.length > 0 ? rawHide : [primaryEl]).filter(
        (n) => n && n !== mountParent && !n.contains?.(mountParent),
      );
      hideWelcomeNodes(safeToHide.length > 0 ? safeToHide : [primaryEl]);

      if (!hostEl) {
        hostEl = doc.createElement('div');
        hostEl.id = OVERVIEW_HOST_ID;
        hostEl.setAttribute('data-ag-no-i18n', 'true');
        hostEl.setAttribute('translate', 'no');
        shadowRoot = hostEl.attachShadow({ mode: 'open' });

        const style = doc.createElement('style');
        style.textContent = OVERVIEW_SHADOW_CSS;

        rootWrap = doc.createElement('div');
        rootWrap.className = 'ov-root';
        shadowRoot.append(style, rootWrap);
      }

      if (hostEl.parentElement !== mountParent || hostEl.nextElementSibling !== primaryEl) {
        mountParent.insertBefore(hostEl, primaryEl);
      }

      // 在输入框上方画布区按偏上光学居中（顶部留白封顶）定位，并适度放宽桌面视图宽度至 820..880px 消除局促小框感
      const scope = findChatContainerAndComposerDock(doc, composerRoot, win || root);
      const chatPane = scope?.chatPane || null;
      const composerDock = scope?.composerDock || composerRoot;
      const isAlreadyUpperZone = mountParent?.getAttribute?.('data-tl-upper-zone') === '1';
      const mountCs = (() => {
        try {
          return mountParent ? win?.getComputedStyle?.(mountParent) : null;
        } catch {
          return null;
        }
      })();
      const isHostOwnScroller = Boolean(
        !isAlreadyUpperZone && mountCs && (mountCs.overflowY === 'auto' || mountCs.overflowY === 'scroll'),
      );
      const isUpperOnly = Boolean(
        mountParent && (!composerDock || !mountParent.contains?.(composerDock)) && !isHostOwnScroller,
      );
      if (upperZoneEl && upperZoneEl !== mountParent) {
        upperZoneEl.style?.removeProperty?.('--tl-ov-pad-bottom');
        upperZoneEl.removeAttribute?.('data-tl-ov-flow');
        upperZoneEl.removeAttribute?.('data-tl-upper-zone');
        upperZoneEl = null;
      }
      if (isUpperOnly) {
        if (mountParent.getAttribute?.('data-tl-upper-zone') !== '1') {
          mountParent.setAttribute?.('data-tl-upper-zone', '1');
        }
        upperZoneEl = mountParent;
      }
      const cw = Math.round(getRectSafe(composerDock)?.width || 0);
      const targetW = cw >= 520 ? Math.max(820, Math.min(880, cw + 140)) : 820;
      if (Math.abs(targetW - lastComposerWidth) >= 4) {
        lastComposerWidth = targetW;
        rootWrap.style?.setProperty?.('--ov-max-w', `${targetW}px`);
      }
      syncWidenedAndClearance(mountParent, composerDock, chatPane, targetW, isHostOwnScroller);

      if (!resizeObs && typeof win.ResizeObserver === 'function') {
        resizeObs = new win.ResizeObserver((entries) => {
          const w = entries?.[0]?.contentRect?.width || rootWrap?.clientWidth || hostEl?.clientWidth || 740;
          rootWrap?.classList.toggle('is-narrow', w < 620);
        });
        resizeObs.observe(hostEl);
      } else if (rootWrap) {
        const w = rootWrap.clientWidth || hostEl.clientWidth || 740;
        rootWrap.classList.toggle('is-narrow', w < 620);
      }

      return true;
    };

    const formatBurnHint = (b, dict) => {
      if (b.isIdleFull) return null;
      if (b.burnStatus === 'danger' && typeof b.burnRatePctPerHour === 'number') {
        const eta = formatCountdown(null, b.etaDepletionSec) || '--';
        return {
          level: 'critical',
          text: `⚠ ${dict.burnDanger.replace('{rate}', b.burnRatePctPerHour.toFixed(1)).replace('{eta}', eta)}`,
        };
      }
      if (b.burnStatus === 'depleted') {
        return { level: 'critical', text: `⚠ ${dict.burnDepleted}` };
      }
      if (b.alertLevel === 'warn' && typeof b.usedPct === 'number') {
        const fast = b.pacingStatus === 'fast' ? dict.warnFast : '';
        return { level: 'warn', text: `⚠ ${dict.warnUsed.replace('{pct}', b.usedPct.toFixed(1))}${fast}` };
      }
      if (b.burnStatus === 'safe' && typeof b.burnRatePctPerHour === 'number') {
        return { level: 'normal', text: `⚡ ${dict.burnSafe.replace('{rate}', b.burnRatePctPerHour.toFixed(1))}` };
      }
      return null;
    };

    const renderHeader = (state, dict, auxState = null) => {
      const ov = state.overview || {};
      const q = state.quota || {};
      const acct = ov.account || {};
      const header = el('header', 'ov-top');
      const left = el('div', 'ov-top-left');

      const displayName = acct.name || '';
      left.appendChild(el('div', 'ov-greet-title', buildTimeGreeting(dict, displayName, win)));

      const tierLabel = acct.tierName || q.tierName;
      const acctParts = [];
      if (tierLabel) acctParts.push(el('span', 'ov-acct-tier', tierLabel));
      if (acct.emailMasked) acctParts.push(el('span', '', acct.emailMasked));
      if (acctParts.length > 0) {
        const acctRow = el('div', 'ov-acct-row');
        acctParts.forEach((node, idx) => {
          if (idx > 0) acctRow.appendChild(el('span', '', '·'));
          acctRow.appendChild(node);
        });
        left.appendChild(acctRow);
      }
      header.appendChild(left);

      const right = el('div', 'ov-meta-right');
      const pre = ov.preChatContext;
      const modelName = pre?.modelDisplay || state.composerModel;
      if (modelName) {
        const chip = el('span', 'ov-status-item');
        chip.append(el('strong', '', modelName));
        if (pre?.maxText) {
          const srcLabel = pre.maxSource === 'override' ? dict.srcOverride : dict.srcReference;
          chip.append(el('span', '', `(${pre.maxText})`));
          chip.title = `${modelName} · ${dict.limitPrefix} ${pre.maxText} (${srcLabel})`;
        }
        right.appendChild(chip);
        right.appendChild(el('span', 'ov-meta-sep'));
      }

      const wd = ov.watchdog;
      const inc = wd && Array.isArray(wd.activeIncidents) && wd.activeIncidents.length > 0 ? wd.activeIncidents[0] : null;
      const isCritWd = Boolean(wd && (!wd.lsHealthy || inc));
      const wdItem = el('span', `ov-status-item${isCritWd ? ' is-crit' : ''}`);
      const wdDot = el('span', `ov-dot${!isCritWd && wd?.enabled && wd?.running ? ' is-ok' : ''}`);
      const wdText = isCritWd
        ? `⚠ ${inc?.title || inc?.summary || dict.wdLsDown}`
        : wd?.enabled && wd?.running
          ? dict.wdOk
          : wd
            ? dict.wdPaused
            : dict.wdStandby;
      wdItem.append(wdDot, el('span', '', wdText));
      right.appendChild(wdItem);

      if (ov.runningOthers?.count > 0) {
        const runItem = el('span', 'ov-status-item is-running');
        if (ov.runningOthers.titles?.length) runItem.title = ov.runningOthers.titles.join(' / ');
        runItem.append(
          el('span', 'ov-dot'),
          el('span', '', dict.bgRunning.replace('{n}', String(ov.runningOthers.count))),
        );
        right.appendChild(runItem);
      }

      if (auxPaneCtrl && typeof auxPaneCtrl.inspect === 'function') {
        const curAux = auxState || auxPaneCtrl.inspect();
        if (curAux?.status === 'closed' || curAux?.status === 'open-inactive') {
          const openLabel = curAux.status === 'open-inactive' ? dict.switchPanel : dict.openPanel;
          const openBtn = el('button', 'ov-open-btn', openLabel);
          openBtn.type = 'button';
          openBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            void auxPaneCtrl.activate?.();
          });
          right.appendChild(openBtn);
        }
        if (curAux?.status && curAux.status !== 'unavailable') {
          const gearBtn = el('button', 'ov-open-btn', '⚙');
          gearBtn.type = 'button';
          gearBtn.title = dict.openSettingsTitle;
          gearBtn.setAttribute('aria-label', dict.openSettingsTitle);
          gearBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            void auxPaneCtrl.openSettings?.('inline');
          });
          right.appendChild(gearBtn);
        }
      } else {
        const hostTrigger = typeof findHostAuxPaneTrigger === 'function' ? findHostAuxPaneTrigger(doc) : null;
        if (hostTrigger) {
          const openBtn = el('button', 'ov-open-btn', dict.openPanel);
          openBtn.type = 'button';
          openBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            hostTrigger.click();
          });
          right.appendChild(openBtn);
        }
      }

      header.appendChild(right);
      return header;
    };

    const renderQuotaPane = (state, dict) => {
      const q = state.quota || {};
      const col = el('section', 'ov-col');
      const head = el('div', 'ov-sec-head');
      const tWrap = el('div', 'ov-sec-title-wrap');
      tWrap.appendChild(el('span', 'ov-sec-title', dict.quotaTitle));
      head.append(tWrap, el('span', 'ov-sec-sub', `${dict.win5h} · ${dict.winWeekly}`));
      col.appendChild(head);

      if (!q.available || !Array.isArray(q.groups) || q.groups.length === 0) {
        const off = el('div', 'ov-offline');
        off.append(el('strong', '', dict.quotaOfflineTitle), el('span', '', dict.quotaOfflineDesc));
        col.appendChild(off);
        return col;
      }

      const groupsWrap = el('div', 'ov-qgroups');
      for (const g of q.groups) {
        const gCard = el('div', `ov-qgroup${g.isActive ? ' is-selected' : ''}`);
        const gHead = el('div', 'ov-qgroup-head');
        const gName = el('div', 'ov-qgroup-name', g.displayName);
        if (g.isActive) gName.appendChild(el('span', 'ov-active-tag', dict.currentGroupTag));
        gHead.appendChild(gName);
        if (g.modelsSummary) {
          const mEl = el('span', 'ov-qgroup-models', g.modelsSummary);
          mEl.title = g.modelsSummary;
          gHead.appendChild(mEl);
        }
        gCard.appendChild(gHead);

        for (const b of g.buckets || []) {
          const bWrap = el('div', 'ov-bucket');
          const bRow = el('div', 'ov-bucket-row');
          const bLbl = b.window === '5h' ? dict.win5h : b.window === 'weekly' ? dict.winWeekly : b.displayName;
          bRow.appendChild(el('span', 'ov-bucket-lbl', bLbl));

          const valWrap = el('span', 'ov-bucket-val');
          const pctNum = typeof b.remainingPct === 'number' && Number.isFinite(b.remainingPct) ? b.remainingPct : null;
          const pctCls = b.alertLevel !== 'normal' ? `ov-pct is-${b.alertLevel}` : 'ov-pct';
          const pctText = pctNum !== null ? `${pctNum.toFixed(1)}%` : '—';
          const cd = b.isIdleFull ? dict.idleFull : formatCountdown(b.resetTime, b.resetsInSec);
          const cdSpan = el('span', '', cd ? (b.isIdleFull ? cd : `${cd} ${dict.resetIn}`) : '');
          countdownTargets.push({ span: cdSpan, bucket: b, dict });
          valWrap.append(el('span', pctCls, pctText));
          if (cdSpan.textContent) valWrap.append(el('span', '', '·'), cdSpan);
          bRow.appendChild(valWrap);

          const track = el('div', 'ov-track');
          const fillCls =
            b.alertLevel !== 'normal'
              ? `ov-fill is-${b.alertLevel}`
              : b.isIdleFull
                ? 'ov-fill is-idle'
                : 'ov-fill';
          const fill = el('div', fillCls);
          fill.style.width = `${Math.max(0, Math.min(100, b.remainingPct ?? 0))}%`;
          track.appendChild(fill);

          const burn = formatBurnHint(b, dict);
          if (burn?.level === 'normal') {
            bWrap.title = burn.text;
          }
          bWrap.append(bRow, track);
          if (burn && burn.level !== 'normal') {
            bWrap.appendChild(el('div', `ov-burn is-${burn.level}`, burn.text));
          }
          gCard.appendChild(bWrap);
        }
        groupsWrap.appendChild(gCard);
      }
      col.appendChild(groupsWrap);
      return col;
    };

    const renderUsagePane = (state, dict, isDark) => {
      const u = state.overview?.usage || null;
      const pane = el('section', 'ov-col');
      const head = el('div', 'ov-sec-head');
      const scopeLabel = formatScopeLabel(u, dict);
      const tWrap = el('div', 'ov-sec-title-wrap');
      tWrap.append(el('span', 'ov-sec-title', dict.usageTitle), el('span', 'ov-sec-sub', `· ${scopeLabel}`));
      head.appendChild(tWrap);

      const periods = el('div', 'ov-periods');
      for (const pId of ['day', 'week', 'month', 'year', 'all']) {
        const btn = el('button', `ov-period-btn${activePeriod === pId ? ' is-active' : ''}`, dict.periods[pId]);
        btn.type = 'button';
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (activePeriod === pId && activeTargetKey === null) return;
          activePeriod = pId;
          activeTargetKey = null;
          onQueryChange?.(activePeriod, null);
        });
        periods.appendChild(btn);
      }
      head.appendChild(periods);
      pane.appendChild(head);

      const sel = u?.selected || {};
      const hitStr =
        typeof sel.cacheHitRate === 'number' && Number.isFinite(sel.cacheHitRate)
          ? `${(sel.cacheHitRate * 100).toFixed(1)}%`
          : '—';

      const kpis = el('div', 'ov-kpi-strip');
      const addKpi = (num, lbl, accent = false, title = '') => {
        const box = el('div', 'ov-kpi');
        const numNode = el('span', `ov-kpi-num${accent ? ' is-accent' : ''}`, num);
        if (title) numNode.title = title;
        box.append(numNode, el('span', 'ov-kpi-lbl', lbl));
        kpis.appendChild(box);
      };
      addKpi(
        sel.totalText || '0',
        `${(sel.turns || 0).toLocaleString()} ${dict.kpiTurns}`,
        true,
        sel.totalTitle || '',
      );
      addKpi(
        hitStr,
        `${dict.kpiCacheHit} · ${dict.kpiSavedPrefix} ${sel.cacheReadText || '0'}`,
      );
      addKpi(
        sel.uncachedText || '0',
        `${dict.kpiUncachedOutput} (${sel.outputText || '0'})`,
      );
      pane.appendChild(kpis);

      const softPanel = el('div', 'ov-soft-panel');
      const series = Array.isArray(u?.series) ? u.series : [];
      if (series.length > 0) {
        const cHead = el('div', 'ov-chart-head');
        cHead.appendChild(el('span', '', formatSeriesTitle(u, dict)));
        if (u?.isDrilledDown) {
          const resetBtn = el('button', 'ov-reset-btn', dict.resetDrill);
          resetBtn.type = 'button';
          resetBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            activeTargetKey = null;
            onQueryChange?.(activePeriod, null);
          });
          cHead.appendChild(resetBtn);
        }
        softPanel.appendChild(cHead);

        const bars = el('div', 'ov-bars');
        const maxVal = Math.max(...series.map((s) => s.totalTokens || 0), 1);
        const totalBars = series.length;
        const midIdx = Math.floor((totalBars - 1) / 2);
        for (let idx = 0; idx < totalBars; idx++) {
          const s = series[idx];
          const isAct = u?.selectedKey && s.key === u.selectedKey;
          const btn = el('button', `ov-bar-btn${isAct ? ' is-active' : ''}`);
          btn.type = 'button';
          btn.title = `${s.key}: ${s.totalText} (${s.turns} ${dict.kpiTurns})`;
          const h = s.totalTokens > 0 ? Math.max(8, (s.totalTokens / maxVal) * 66) : 5;
          const col = el('div', 'ov-bar-col');
          col.style.height = `${h.toFixed(1)}px`;
          const showLbl = totalBars <= 6 || idx === 0 || idx === midIdx || idx === totalBars - 1 || isAct;
          const lblText = showLbl ? (s.label || s.key) : '\u00A0';
          btn.append(col, el('span', 'ov-bar-lbl', lblText));
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const nextKey = activeTargetKey === s.key ? null : s.key;
            activeTargetKey = nextKey;
            onQueryChange?.(activePeriod, nextKey);
          });
          bars.appendChild(btn);
        }
        softPanel.appendChild(bars);
      }

      const modelsBox = el('div', 'ov-models');
      const mHead = el('div', 'ov-models-head');
      mHead.append(el('span', '', dict.modelsTitle), el('span', '', scopeLabel));
      modelsBox.appendChild(mHead);

      const models = Array.isArray(u?.byModel) ? u.byModel : [];
      if (models.length === 0) {
        modelsBox.appendChild(el('div', 'ov-footnote', dict.modelsEmpty));
      } else {
        for (const m of models.slice(0, 5)) {
          const swatchColor = getModelSwatchColor(m.model, isDark);
          const row = el('div', 'ov-model-row');
          const line = el('div', 'ov-model-line');
          const mLeft = el('div', 'ov-model-left');
          const swatch = el('span', 'ov-model-swatch');
          swatch.style.background = swatchColor;
          mLeft.append(swatch, el('span', 'ov-model-name', m.model));
          const sharePct = typeof m.sharePct === 'number' && Number.isFinite(m.sharePct) ? m.sharePct : 0;
          const stat = el('span', 'ov-model-stat', `${m.totalText} · ${sharePct.toFixed(0)}%`);
          if (m.totalTitle) stat.title = m.totalTitle;
          line.append(mLeft, stat);
          const track = el('div', 'ov-mini-track');
          const fill = el('div', 'ov-mini-fill');
          fill.style.width = `${Math.min(100, Math.max(4, sharePct)).toFixed(1)}%`;
          fill.style.background = swatchColor;
          track.appendChild(fill);
          row.append(line, track);
          modelsBox.appendChild(row);
        }
      }
      softPanel.appendChild(modelsBox);
      pane.appendChild(softPanel);
      pane.appendChild(el('div', 'ov-footnote', dict.footnote));
      return pane;
    };

    const render = (state, prefs) => {
      if (!rootWrap || !state) return;
      const lang = prefs?.lang === 'en' ? 'en' : 'zh-CN';
      const dict = OVERVIEW_I18N[lang] || OVERVIEW_I18N['zh-CN'];
      const theme = typeof detectTheme === 'function' ? detectTheme(doc, win, state.hostTheme) : 'light';
      const isDark = theme === 'dark';
      rootWrap.setAttribute('data-theme', theme);
      const auxState = auxPaneCtrl && typeof auxPaneCtrl.inspect === 'function' ? auxPaneCtrl.inspect() : null;

      const renderKey = JSON.stringify({
        lang,
        theme,
        p: activePeriod,
        k: activeTargetKey,
        m: state.composerModel || null,
        q: state.quota || null,
        ov: state.overview || null,
        aux: auxState?.status || null,
      });
      if (renderKey === lastRenderKey && rootWrap.childNodes?.length > 0) {
        return;
      }
      lastRenderKey = renderKey;

      stopCountdown();
      rootWrap.replaceChildren();
      rootWrap.appendChild(renderHeader(state, dict, auxState));

      const grid = el('div', 'ov-editorial-grid');
      grid.append(renderUsagePane(state, dict, isDark), renderQuotaPane(state, dict));
      rootWrap.appendChild(grid);

      if (countdownTargets.length > 0) {
        countdownTimer = win.setInterval(updateCountdowns, 1000);
      }
    };

    const sync = ({ state, prefs, failCount = 0, composerRoot }) => {
      const inline = prefs?.inlineStatus || {};
      const shouldShow =
        Boolean(state?.ok) &&
        !state.hasConversation &&
        failCount < 2 &&
        inline.enabled !== false &&
        inline.showEmptyOverview !== false &&
        Boolean(composerRoot);

      if (!shouldShow) {
        unmount();
        return false;
      }
      if (!ensureMounted(composerRoot)) {
        return false;
      }
      render(state, prefs);
      return true;
    };

    return {
      getQuery: () => ({ period: activePeriod, targetKey: activeTargetKey }),
      sync,
      destroy: unmount,
    };
  }

  function createBrandSvg(doc) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = doc.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 128 128');
    svg.setAttribute('width', '15');
    svg.setAttribute('height', '15');
    svg.setAttribute('aria-hidden', 'true');
    const arc = doc.createElementNS(ns, 'circle');
    arc.setAttribute('cx', '64');
    arc.setAttribute('cy', '64');
    arc.setAttribute('r', '46');
    arc.setAttribute('fill', 'none');
    arc.setAttribute('stroke', '#3b82f6');
    arc.setAttribute('stroke-width', '12');
    arc.setAttribute('stroke-linecap', 'round');
    arc.setAttribute('stroke-dasharray', '220 70');
    arc.setAttribute('transform', 'rotate(-135 64 64)');
    const r1 = doc.createElementNS(ns, 'rect');
    r1.setAttribute('x', '46');
    r1.setAttribute('y', '64');
    r1.setAttribute('width', '10');
    r1.setAttribute('height', '18');
    r1.setAttribute('rx', '4');
    r1.setAttribute('fill', '#3b82f6');
    const r2 = doc.createElementNS(ns, 'rect');
    r2.setAttribute('x', '59');
    r2.setAttribute('y', '48');
    r2.setAttribute('width', '10');
    r2.setAttribute('height', '34');
    r2.setAttribute('rx', '4');
    r2.setAttribute('fill', '#06b6d4');
    const r3 = doc.createElementNS(ns, 'rect');
    r3.setAttribute('x', '72');
    r3.setAttribute('y', '38');
    r3.setAttribute('width', '10');
    r3.setAttribute('height', '44');
    r3.setAttribute('rx', '4');
    r3.setAttribute('fill', '#10b981');
    svg.append(arc, r1, r2, r3);
    return svg;
  }

  root.__tokenLensOverview = {
    OVERVIEW_HOST_ID,
    setPrehide,
    findEmptyWelcomeTarget,
    collectSiblingWelcomeNodes,
    createOverviewController,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
