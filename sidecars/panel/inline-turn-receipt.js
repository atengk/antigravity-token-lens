/**
 * 响应回合左下角回执（Turn Receipt）模块，通过被动 CDP 与隔离 Shadow DOM 在已完成 AI 回复左下角挂载耗时、时间范围、速率、消耗与上下文水位。
 *
 * @author Ateng
 * @since 2026-12-01
 */

(function initTokenLensTurnReceipt(root) {
  'use strict';

  const RECEIPT_HOST_CLASS = 'tl-turn-receipt-host';
  const RECEIPT_HOST_ATTR = 'data-tl-turn-receipt';
  const HOVER_OPEN_DELAY_MS = 300;
  const HOVER_CLOSE_DELAY_MS = 220;

  const ACTIVE_MSG_SELECTOR =
    '[data-message-id], [data-testid*="conversation-turn" i], [data-testid*="user-message" i], [data-testid*="assistant-message" i], [data-testid="agent-response"]';
  const EXCLUDED_CONTAINER_RE =
    /(?:sidebar|side-bar|activitybar|statusbar|panel|terminal|xterm|monaco-editor|quick-input|inline-edit|inline-chat)/i;

  const RELATIVE_TIME_RE =
    /^(?:just\s+now|now|(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|mo|mos|month|months|y|yr|yrs|year|years)\s*ago|刚刚|几秒前|(\d+)\s*(秒|分钟|小时|天|周|个月|年)前)$/i;

  const THUMBS_UP_RE = /(?:thumb[-_\s]?up|thumbs[-_\s]?up|good|helpful|upvote|赞|点赞|好评)/i;
  const THUMBS_DOWN_RE = /(?:thumb[-_\s]?down|thumbs[-_\s]?down|bad|unhelpful|downvote|dislike|踩|点踩|差评)/i;
  const COPY_BTN_RE = /(?:copy|复制)/i;
  const USER_ACTION_BTN_RE = /(?:undo|revert|restore|rollback|withdraw|rotate-ccw|corner-up-left|\bedit\b|撤销|撤回|回退|还原|恢复|编辑)/i;

  const RECEIPT_I18N = {
    'zh-CN': {
      cachePrefix: '缓存',
      ctxPrefix: '上下文',
      rebuiltTag: '缓存重建',
      retryTag: '重试×{n}',
      subagentTag: '子代理×{n}',
      interruptedTag: '已中断',
      failedTag: '失败',
      statusCompleted: '已完成',
      statusInterrupted: '已中断',
      statusFailed: '失败',
      statusOffline: '离线估算',
      popWall: '端到端总耗时',
      popTtft: '首字延迟 (TTFT)',
      popStream: '纯流式生成',
      popTools: '工具累计耗时',
      popUncached: '未命中输入',
      popCacheRead: '缓存读取',
      popCacheWrite: '缓存写入',
      popOutput: '本轮输出',
      popThinkingResp: '思考 / 正文',
      popCalls: '模型调用次数',
      popCallsUnit: '{n} 次调用',
      popRetry: '重试额外消耗',
      popContext: '回合末上下文水位',
      popSubagents: '本轮调起子代理 ({n})',
      popToolsUsed: '本轮工具',
      btnCopy: '复制本轮回执',
      btnCopied: '已复制 ✓',
    },
    en: {
      cachePrefix: 'Cache',
      ctxPrefix: 'Ctx',
      rebuiltTag: 'Rebuilt',
      retryTag: 'Retry×{n}',
      subagentTag: 'Sub×{n}',
      interruptedTag: 'Stopped',
      failedTag: 'Failed',
      statusCompleted: 'Completed',
      statusInterrupted: 'Stopped',
      statusFailed: 'Failed',
      statusOffline: 'Est. Offline',
      popWall: 'Total Elapsed',
      popTtft: 'TTFT',
      popStream: 'Streaming',
      popTools: 'Tools Time',
      popUncached: 'Uncached In',
      popCacheRead: 'Cache Read',
      popCacheWrite: 'Cache Write',
      popOutput: 'Round Output',
      popThinkingResp: 'Think / Resp',
      popCalls: 'LLM Calls',
      popCallsUnit: '{n} calls',
      popRetry: 'Retry Overhead',
      popContext: 'Context at End',
      popSubagents: 'Subagents Spawned ({n})',
      popToolsUsed: 'Tools Used',
      btnCopy: 'Copy Receipt',
      btnCopied: 'Copied ✓',
    },
  };

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function sameLocalDay(a, b) {
    return (
      a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate()
    );
  }

  function formatFullDateRange(startedAtMs, endedAtMs, isEstimatedTiming) {
    if (typeof startedAtMs !== 'number' || !Number.isFinite(startedAtMs)) return '';
    const s = new Date(startedAtMs);
    const fmtFull = (d) =>
      `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
    const fmtTime = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
    if (typeof endedAtMs !== 'number' || !Number.isFinite(endedAtMs)) return fmtFull(s);
    const e = new Date(endedAtMs);
    const est = isEstimatedTiming ? '~' : '';
    return sameLocalDay(s, e) ? `${fmtFull(s)} – ${est}${fmtTime(e)}` : `${fmtFull(s)} – ${est}${fmtFull(e)}`;
  }

  function formatLocalClockRange(startedAtMs, endedAtMs, isEstimatedTiming, nowMs = Date.now()) {
    if (typeof startedAtMs !== 'number' || !Number.isFinite(startedAtMs)) return '';
    const s = new Date(startedAtMs);
    const now = new Date(nowMs);
    const hasEnd = typeof endedAtMs === 'number' && Number.isFinite(endedAtMs);
    const e = hasEnd ? new Date(endedAtMs) : s;
    const fmtTime = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
    const fmtDay = (d) => `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    const crossDay = !sameLocalDay(s, e);
    const notToday = !sameLocalDay(s, now) || !sameLocalDay(e, now);
    const startStr = notToday || crossDay ? `${fmtDay(s)} ${fmtTime(s)}` : fmtTime(s);
    const endStr = crossDay ? `${fmtDay(e)} ${fmtTime(e)}` : fmtTime(e);
    return hasEnd ? `${startStr}–${isEstimatedTiming ? '~' : ''}${endStr}` : startStr;
  }

  /**
   * 将界面相对时间标签（如 "8m ago"、"Just now"、"5分钟前"）解析为近似秒数。
   *
   * @param {string} rawText 标签文本
   * @return {number|null}
   */
  function parseRelativeAgeSec(rawText) {
    const text = String(rawText || '').replace(/\s+/g, ' ').trim();
    if (!text) return null;
    const m = text.match(RELATIVE_TIME_RE);
    if (!m) return null;
    if (/^(?:just\s+now|now|刚刚|几秒前)$/i.test(text)) return 5;

    const num = Number(m[1] || m[3]);
    const unit = String(m[2] || m[4] || '').toLowerCase();
    if (!Number.isFinite(num) || num < 0) return null;

    if (unit === 's' || unit.startsWith('sec') || unit === '秒') return num;
    if (unit === 'm' || unit.startsWith('min') || unit === '分钟') return num * 60;
    if (unit === 'h' || unit.startsWith('hr') || unit.startsWith('hour') || unit === '小时') return num * 3600;
    if (unit === 'd' || unit.startsWith('day') || unit === '天') return num * 86400;
    if (unit === 'w' || unit.startsWith('wk') || unit.startsWith('week') || unit === '周') return num * 7 * 86400;
    if (unit === 'mo' || unit.startsWith('month') || unit === '个月') return num * 30 * 86400;
    if (unit === 'y' || unit.startsWith('yr') || unit.startsWith('year') || unit === '年') return num * 365 * 86400;
    return null;
  }

  /**
   * 判断页面相对时间与回合结束时间戳是否在合理容差范围内，避免长对话或缺失页脚造成数据错位串台。
   *
   * @param {number|null} relativeAgeSec 界面解析出的相对秒数
   * @param {number|null} endedAtMs 回合结束时间戳
   * @param {number} [nowMs=Date.now()] 当前毫秒时间戳
   * @return {boolean}
   */
  function isRelativeAgeCompatible(relativeAgeSec, endedAtMs, nowMs = Date.now()) {
    if (relativeAgeSec === null || relativeAgeSec === undefined) return true;
    if (typeof endedAtMs !== 'number' || !Number.isFinite(endedAtMs)) return true;

    const actualSec = Math.max(0, (nowMs - endedAtMs) / 1000);
    if (relativeAgeSec <= 30) {
      return actualSec <= 150;
    }
    const tol = Math.max(150, relativeAgeSec * 0.45 + 120);
    return Math.abs(actualSec - relativeAgeSec) <= tol;
  }

  function isElementVisible(el) {
    if (!el) return false;
    if (el.style?.display === 'none') return false;
    if (typeof el.offsetParent !== 'undefined' && el.offsetParent !== null) return true;
    if (typeof el.getClientRects === 'function') return el.getClientRects().length > 0;
    return true;
  }

  function isExcludedOrOwnNode(el) {
    let cur = el;
    for (let i = 0; i < 8 && cur; i++) {
      const id = String(cur.id || '');
      const cls = typeof cur.className === 'string' ? cur.className : '';
      const testId = cur.getAttribute?.('data-testid') || '';
      const tag = String(cur.tagName || '').toUpperCase();
      if (
        cur.getAttribute?.(RECEIPT_HOST_ATTR) === '1' ||
        cls.includes(RECEIPT_HOST_CLASS) ||
        id === 'tl-empty-overview-host' ||
        id === 'tl-inline-composer-host' ||
        tag === 'PRE' ||
        tag === 'CODE' ||
        EXCLUDED_CONTAINER_RE.test(`${cls} ${testId}`)
      ) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function isInsideUserMessage(el, stopAt = null) {
    let cur = el;
    for (let i = 0; i < 10 && cur && cur !== stopAt; i++) {
      const testId = String(cur.getAttribute?.('data-testid') || '');
      const roleAttr = String(
        cur.getAttribute?.('data-role') ||
          cur.getAttribute?.('data-author') ||
          cur.getAttribute?.('data-sender') ||
          cur.getAttribute?.('data-message-author') ||
          '',
      );
      if (/user[-_]?(?:message|prompt|bubble|query)/i.test(testId) || /^(?:user|human)$/i.test(roleAttr.trim())) {
        return true;
      }
      if (/assistant[-_]?message|agent[-_]?response|conversation[-_]?turn/i.test(testId) || /^(?:assistant|model|bot)$/i.test(roleAttr.trim())) {
        return false;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function getButtonProbeText(btn) {
    if (!btn) return '';
    const svg = btn.querySelector?.('svg');
    const svgCls = typeof svg?.className === 'string' ? svg.className : svg?.getAttribute?.('class') || '';
    const svgTestId = svg?.getAttribute?.('data-testid') || '';
    return [
      btn.getAttribute?.('data-testid') || '',
      btn.getAttribute?.('aria-label') || '',
      btn.getAttribute?.('title') || '',
      svgCls,
      svgTestId,
    ].join(' ');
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

  function findChatScope(doc, composerRoot) {
    if (!composerRoot) return { chatPane: doc?.body || null, composerDock: null };
    const winHeight = root?.innerHeight || doc?.documentElement?.clientHeight || 900;
    let cur = composerRoot;
    let composerDock = composerRoot;
    let chatPane = null;

    for (let d = 0; d < 9 && cur && cur.parentElement; d++) {
      const p = cur.parentElement;
      if (p === doc.body || p === doc.documentElement) break;

      const curRect = getRectSafe(cur);
      const pRect = getRectSafe(p);
      if (curRect && pRect) {
        const jumpedAcrossSidebar =
          (pRect.left < curRect.left - 100 && curRect.height >= winHeight * 0.45) ||
          (pRect.width > curRect.width + 180 && pRect.left < 60 && curRect.left >= 140 && curRect.height >= winHeight * 0.45);
        if (jumpedAcrossSidebar) break;
      } else {
        const pCls = typeof p.className === 'string' ? p.className : '';
        const hasExternalNav =
          Boolean(p.querySelector?.('nav, [role="navigation"]')) &&
          !cur.querySelector?.('nav, [role="navigation"]') &&
          !pCls.includes('chat');
        if (hasExternalNav) break;
      }

      const siblings = [...(p.children || [])].filter((c) => c !== cur);
      const hasMsgs = siblings.some((c) => Boolean(c.querySelector?.(ACTIVE_MSG_SELECTOR)));
      if (hasMsgs) {
        composerDock = cur;
        chatPane = p;
        break;
      }

      if (pRect && curRect && pRect.height < Math.max(360, winHeight * 0.45)) {
        composerDock = p;
      } else if (siblings.length > 0 && !chatPane) {
        composerDock = cur;
        chatPane = p;
      }
      cur = p;
    }

    return { chatPane: chatPane || doc.body || doc.documentElement, composerDock };
  }

  function getVisibleOwnTextExcludingHosts(el) {
    if (!el) return '';
    const raw = String(el.textContent || '');
    return raw.replace(/\s+/g, ' ').trim();
  }

  function isCompactIconButton(btn) {
    const label = String(btn.textContent || '').replace(/\s+/g, ' ').trim();
    if (label.length > 12) return false;
    return Boolean(btn.querySelector?.('svg')) || THUMBS_UP_RE.test(getButtonProbeText(btn)) || THUMBS_DOWN_RE.test(getButtonProbeText(btn));
  }

  function isRelativeTimeLeaf(el) {
    if (!el || isExcludedOrOwnNode(el)) return false;
    const cls = typeof el.className === 'string' ? el.className : '';
    if (cls.includes(RECEIPT_HOST_CLASS)) return false;
    if (el.querySelector?.(`[${RECEIPT_HOST_ATTR}]`)) return false;
    if (el.querySelector?.('button, [role="button"], input, textarea')) return false;
    const text = getVisibleOwnTextExcludingHosts(el);
    if (!text || text.length > 32) return false;
    return parseRelativeAgeSec(text) !== null;
  }

  function isTimeBeforeButtons(row, timeEl, buttons) {
    if (!row || !timeEl || !Array.isArray(buttons) || buttons.length === 0) return false;
    const timeRect = getRectSafe(timeEl);
    const btnRects = buttons.map(getRectSafe).filter((r) => r && r.width > 0 && r.height > 0);
    if (timeRect && timeRect.width > 0 && timeRect.height > 0 && btnRects.length > 0) {
      const minBtnLeft = Math.min(...btnRects.map((r) => r.left));
      const maxBtnRight = Math.max(...btnRects.map((r) => r.right));
      if (timeRect.right <= minBtnLeft + 4) return true;
      if (timeRect.left >= maxBtnRight - 4) return false;
    }

    const btnSet = new Set(buttons);
    const stack = [...(row.children || [])].reverse();
    while (stack.length > 0) {
      const node = stack.pop();
      if (!node) continue;
      if (node === timeEl) return true;
      if (btnSet.has(node)) return false;
      const children = node.children || [];
      for (let i = children.length - 1; i >= 0; i--) {
        stack.push(children[i]);
      }
    }
    return false;
  }

  function isRightAlignedRow(row, chatPane) {
    const rowRect = getRectSafe(row);
    const chatRect = getRectSafe(chatPane);
    if (!rowRect || !chatRect || chatRect.width < 240 || rowRect.width <= 0) return false;
    if (rowRect.width >= chatRect.width * 0.55) return false;
    const leftGap = rowRect.left - chatRect.left;
    const rightGap = chatRect.right - rowRect.right;
    return leftGap > rightGap + 60 && rowRect.left > chatRect.left + chatRect.width * 0.45;
  }

  /**
   * 在聊天主画布内定位所有已渲染的 AI 回复左下角页脚行（`[Copy][ThumbsUp][ThumbsDown] <time>`）。
   *
   * @param {Document} doc 文档对象
   * @param {Element|null} composerRoot 输入框根元素
   * @return {Array<{ footerRow: Element, timeEl: Element, relativeAgeSec: number|null, confidence: 'high'|'structural' }>}
   */
  function findAssistantFooterAnchors(doc, composerRoot) {
    if (!doc?.querySelectorAll) return [];
    const scope = findChatScope(doc, composerRoot);
    const chatPane = scope?.chatPane || doc.body;
    const composerDock = scope?.composerDock || composerRoot;
    if (!chatPane?.querySelectorAll) return [];

    const anchors = [];
    const seenRows = new Set();
    const candidates = chatPane.querySelectorAll('span, div, time, p');

    for (const timeEl of candidates) {
      if (!isElementVisible(timeEl)) continue;
      if (composerDock && (composerDock.contains?.(timeEl) || timeEl.contains?.(composerDock))) continue;
      if (!isRelativeTimeLeaf(timeEl)) continue;
      if (isInsideUserMessage(timeEl, chatPane)) continue;

      // 优先选择最贴近时间戳文本的叶子节点（跳过包裹外层）
      const childWithSameText = [...(timeEl.children || [])].some((ch) => isRelativeTimeLeaf(ch));
      if (childWithSameText) continue;

      let row = timeEl.parentElement;
      let matched = null;
      for (let depth = 0; depth < 3 && row && row !== chatPane; depth++) {
        if (composerDock && row.contains?.(composerDock)) break;
        if (isExcludedOrOwnNode(row)) break;

        const buttons = [...(row.querySelectorAll?.('button, [role="button"]') || [])].filter(
          (b) => !b.closest?.(`[${RECEIPT_HOST_ATTR}]`),
        );
        if (buttons.length >= 2 && buttons.length <= 6) {
          const rect = typeof row.getBoundingClientRect === 'function' ? row.getBoundingClientRect() : null;
          if (rect && rect.height > 76) {
            row = row.parentElement;
            continue;
          }

          let hasThumb = false;
          let hasCopy = false;
          let hasUserActionBtn = false;
          let compactIconCount = 0;
          for (const btn of buttons) {
            const probe = getButtonProbeText(btn);
            if (THUMBS_UP_RE.test(probe) || THUMBS_DOWN_RE.test(probe)) hasThumb = true;
            if (COPY_BTN_RE.test(probe)) hasCopy = true;
            if (USER_ACTION_BTN_RE.test(probe)) hasUserActionBtn = true;
            if (isCompactIconButton(btn)) compactIconCount++;
          }

          // 用户消息页脚典型特征为右对齐或时间戳在 [Copy][Undo/Edit] 左侧且无赞踩按钮，命中时立即中止以免误攀升至外层回合容器
          const looksLikeUserFooter =
            !hasThumb &&
            (hasUserActionBtn ||
              isRightAlignedRow(row, chatPane) ||
              (compactIconCount < 3 && isTimeBeforeButtons(row, timeEl, buttons)));
          if (looksLikeUserFooter) {
            break;
          }

          if (hasThumb || (hasCopy && compactIconCount >= 2) || compactIconCount >= 3) {
            matched = {
              footerRow: row,
              timeEl,
              relativeAgeSec: parseRelativeAgeSec(getVisibleOwnTextExcludingHosts(timeEl)),
              confidence: hasThumb ? 'high' : 'structural',
            };
            break;
          }
        }
        row = row.parentElement;
      }

      if (matched && !seenRows.has(matched.footerRow)) {
        seenRows.add(matched.footerRow);
        anchors.push(matched);
      }
    }

    return anchors;
  }

  /**
   * 按“宁缺毋滥”原则将 DOM 页脚列表与后端 responseTurns 逆序对齐，防止虚拟滚动或未结算尾轮造成数据串台。
   *
   * @param {Array<object>} anchors 按页面自上而下顺序发现的页脚锚点
   * @param {Array<object>} responseTurns 按时间正序排列的 Response Turn 数组
   * @param {number} [nowMs=Date.now()] 当前毫秒时间戳
   * @param {{ isRunning?: boolean }} [options] 对齐选项（当前会话是否仍在运行）
   * @return {Array<{ anchor: object, turn: object }>}
   */
  function alignAnchorsToResponseTurns(anchors, responseTurns, nowMs = Date.now(), { isRunning = false } = {}) {
    if (!Array.isArray(anchors) || !Array.isArray(responseTurns) || anchors.length === 0 || responseTurns.length === 0) {
      return [];
    }

    let candidateTurns = responseTurns;
    let candidateAnchors = anchors;
    const lastTurn = responseTurns[responseTurns.length - 1];
    const lastAnchor = anchors[anchors.length - 1];
    const hasActiveRun = Boolean(isRunning) || Boolean(lastTurn && lastTurn.settled === false);

    // 若最新回合仍在运行或尚未结算，先判断界面末尾是否尚未渲染该轮页脚
    if (lastTurn && lastTurn.settled === false) {
      const elapsedSinceStartSec =
        typeof lastTurn.startedAtMs === 'number' && Number.isFinite(lastTurn.startedAtMs)
          ? Math.max(0, (nowMs - lastTurn.startedAtMs) / 1000)
          : null;
      const withinRunningStartWindow =
        elapsedSinceStartSec === null ||
        lastAnchor.relativeAgeSec === null ||
        lastAnchor.relativeAgeSec <= elapsedSinceStartSec + 150;
      const lastAnchorMatchesRunningTail =
        anchors.length === responseTurns.length &&
        withinRunningStartWindow &&
        (lastAnchor.relativeAgeSec === null ||
          lastAnchor.relativeAgeSec <= 45 ||
          (elapsedSinceStartSec !== null
            ? lastAnchor.relativeAgeSec <= Math.max(150, elapsedSinceStartSec * 1.45 + 120)
            : isRelativeAgeCompatible(lastAnchor.relativeAgeSec, lastTurn.endedAtMs, nowMs)));

      if (!lastAnchorMatchesRunningTail) {
        candidateTurns = responseTurns.slice(0, -1);
      }
    }

    if (candidateTurns.length === 0) return [];

    // 最新回合处于预检或流式空档时，界面若已渲染 1 个末尾占位页脚，仅剔除该末尾运行态锚点而不误清空历史回执
    if (hasActiveRun && candidateAnchors.length === candidateTurns.length + 1) {
      const tailAnchor = candidateAnchors[candidateAnchors.length - 1];
      if (tailAnchor && (tailAnchor.relativeAgeSec === null || tailAnchor.relativeAgeSec <= 60)) {
        candidateAnchors = candidateAnchors.slice(0, -1);
      }
    }

    // 若页面页脚数量多于已知回合数，说明存在未追踪卡片或异常重复页脚，宁可全部跳过避免错位
    if (candidateAnchors.length > candidateTurns.length) {
      return [];
    }

    const pairs = [];
    let tIdx = candidateTurns.length - 1;
    let aIdx = candidateAnchors.length - 1;

    while (aIdx >= 0 && tIdx >= 0) {
      const anchor = candidateAnchors[aIdx];
      const turn = candidateTurns[tIdx];

      if (turn.settled === false) {
        aIdx--;
        tIdx--;
        continue;
      }

      if (!isRelativeAgeCompatible(anchor.relativeAgeSec, turn.endedAtMs, nowMs)) {
        break;
      }

      pairs.push({ anchor, turn });
      aIdx--;
      tIdx--;
    }

    return pairs.reverse();
  }

  const RECEIPT_SHADOW_CSS = `
    :host {
      display: inline-flex;
      align-items: center;
      position: relative;
      max-width: 100%;
      min-width: 0;
      vertical-align: middle;
      font-family: Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      z-index: 15;
    }
    .tl-tr-root {
      --tl-pop-bg: #ffffff;
      --tl-fg: rgba(51, 65, 85, 0.86);
      --tl-fg-strong: #0f172a;
      --tl-muted: rgba(100, 116, 139, 0.84);
      --tl-dot: rgba(100, 116, 139, 0.42);
      --tl-hover: rgba(15, 23, 42, 0.055);
      --tl-border: rgba(15, 23, 42, 0.14);
      --tl-soft: rgba(15, 23, 42, 0.045);
      --tl-track: rgba(148, 163, 184, 0.28);
      --tl-accent: var(--primary, #2563eb);
      --tl-ok: var(--primary, #2563eb);
      --tl-warn: #d97706;
      --tl-crit: #dc2626;
      --tl-shadow: 0 12px 30px rgba(15, 23, 42, 0.14);
      position: relative;
      display: inline-flex;
      align-items: center;
      max-width: 100%;
      min-width: 0;
      color: var(--tl-muted);
    }
    .tl-tr-root[data-theme="dark"] {
      --tl-pop-bg: #141720;
      --tl-fg: rgba(218, 226, 240, 0.82);
      --tl-fg-strong: #eef1f7;
      --tl-muted: rgba(148, 160, 182, 0.72);
      --tl-dot: rgba(148, 160, 182, 0.36);
      --tl-hover: rgba(255, 255, 255, 0.06);
      --tl-border: rgba(148, 163, 184, 0.2);
      --tl-soft: rgba(255, 255, 255, 0.06);
      --tl-track: rgba(148, 163, 184, 0.26);
      --tl-accent: var(--primary, #60a5fa);
      --tl-ok: var(--primary, #3186ff);
      --tl-warn: #f59e0b;
      --tl-crit: #f87171;
      --tl-shadow: 0 16px 38px rgba(0, 0, 0, 0.45);
    }
    .tl-tr-btn {
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      row-gap: 2px;
      max-width: 100%;
      padding: 1px 5px;
      margin-left: 2px;
      border: 0;
      border-radius: 5px;
      background: transparent;
      color: var(--tl-muted);
      font: inherit;
      font-size: 11.5px;
      line-height: 16px;
      font-variant-numeric: tabular-nums;
      text-align: left;
      cursor: pointer;
      user-select: text;
      transition: background 0.15s ease, color 0.15s ease;
    }
    .tl-tr-btn:hover, .tl-tr-btn.is-open {
      background: var(--tl-hover);
      color: var(--tl-fg);
    }
    .tl-tr-seg {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      white-space: nowrap;
    }
    .tl-tr-dot {
      margin: 0 5px;
      color: var(--tl-dot);
      font-weight: 600;
      pointer-events: none;
    }
    .tl-tr-lead {
      margin: 0 5px 0 2px;
      color: var(--tl-dot);
      font-weight: 600;
      pointer-events: none;
    }
    .is-warn { color: var(--tl-warn); font-weight: 560; }
    .is-critical { color: var(--tl-crit); font-weight: 600; }
    .is-accent { color: var(--tl-accent); font-weight: 560; }
    .tl-tr-pop {
      position: absolute;
      left: 0;
      bottom: calc(100% + 6px);
      width: 318px;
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
      line-height: 1.4;
      font-variant-numeric: tabular-nums;
      z-index: 60;
    }
    .tl-tr-pop.is-below {
      bottom: auto;
      top: calc(100% + 6px);
    }
    .tl-tr-pop.hidden { display: none; }
    .tl-pop-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8px;
    }
    .tl-pop-title {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }
    .tl-pop-model {
      font-weight: 650;
      font-size: 12px;
      color: var(--tl-fg-strong);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .tl-pop-time {
      font-size: 10.5px;
      color: var(--tl-muted);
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
    .tl-tag.is-warn { color: var(--tl-warn); border-color: color-mix(in srgb, var(--tl-warn) 45%, transparent); }
    .tl-tag.is-critical { color: var(--tl-crit); border-color: color-mix(in srgb, var(--tl-crit) 45%, transparent); }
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
      min-width: 0;
    }
    .tl-k { font-size: 10px; color: var(--tl-muted); }
    .tl-v {
      font-size: 11.5px;
      font-weight: 600;
      color: var(--tl-fg-strong);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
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
    .tl-sub-item {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      font-size: 11px;
      color: var(--tl-fg);
    }
    .tl-sub-role {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .tl-actions {
      display: flex;
      justify-content: flex-end;
      align-items: center;
      gap: 6px;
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
    .tl-btn:hover { border-color: var(--tl-accent); color: var(--tl-fg-strong); }
  `;

  function createTurnReceiptController({ doc, win, detectTheme }) {
    const mounted = new Map();
    let activeOpenEntry = null;
    let disposed = false;

    const el = (tag, className, text) => {
      const node = doc.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined && text !== null) node.textContent = String(text);
      return node;
    };

    function copyTextSafe(text) {
      if (!text) return Promise.resolve(false);
      if (win.navigator?.clipboard?.writeText) {
        return win.navigator.clipboard.writeText(text).then(() => true).catch(() => false);
      }
      try {
        const ta = doc.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        doc.body?.appendChild(ta);
        ta.select();
        const ok = Boolean(doc.execCommand?.('copy'));
        ta.remove();
        return Promise.resolve(ok);
      } catch {
        return Promise.resolve(false);
      }
    }

    function clearTimers(entry) {
      win.clearTimeout(entry.hoverOpenTimer);
      win.clearTimeout(entry.hoverCloseTimer);
    }

    function closeEntry(entry) {
      if (!entry) return;
      clearTimers(entry);
      entry.pinned = false;
      entry.hoverOpen = false;
      entry.popEl.classList.add('hidden');
      entry.btnEl.classList.remove('is-open');
      if (activeOpenEntry === entry) activeOpenEntry = null;
    }

    function positionPopover(entry) {
      const hostRect = typeof entry.hostEl.getBoundingClientRect === 'function'
        ? entry.hostEl.getBoundingClientRect()
        : null;
      const winHeight = win.innerHeight || doc.documentElement?.clientHeight || 900;
      if (hostRect && hostRect.top < 280 && winHeight - hostRect.bottom > hostRect.top) {
        entry.popEl.classList.add('is-below');
      } else {
        entry.popEl.classList.remove('is-below');
      }
    }

    function openEntry(entry, { pin = false } = {}) {
      if (activeOpenEntry && activeOpenEntry !== entry) {
        closeEntry(activeOpenEntry);
      }
      activeOpenEntry = entry;
      if (pin) entry.pinned = true;
      else entry.hoverOpen = true;
      renderPopover(entry);
      positionPopover(entry);
      entry.popEl.classList.remove('hidden');
      entry.btnEl.classList.add('is-open');
    }

    function renderInlineText(entry) {
      const { turn, lang } = entry;
      const dict = RECEIPT_I18N[lang] || RECEIPT_I18N['zh-CN'];
      const segments = [];

      const clockRange = formatLocalClockRange(turn.startedAtMs, turn.endedAtMs, turn.isEstimatedTiming) || turn.timeRangeText;
      if (clockRange || turn.elapsedText) {
        const timeStr = clockRange && turn.elapsedText
          ? `${clockRange} (${turn.elapsedText})`
          : clockRange || turn.elapsedText;
        segments.push(el('span', 'tl-tr-seg', timeStr));
      }

      if (turn.rateText) {
        segments.push(el('span', 'tl-tr-seg', turn.rateText));
      }

      const ioSeg = el('span', 'tl-tr-seg', `↑${turn.uncachedText} ↓${turn.outputText}`);
      if (turn.uncachedTitle || turn.outputTitle) {
        ioSeg.title = `↑ ${turn.uncachedTitle || turn.uncachedText} / ↓ ${turn.outputTitle || turn.outputText}`;
      }
      segments.push(ioSeg);

      if (turn.cacheHitRate !== null) {
        const cls = turn.cacheRebuilt ? 'tl-tr-seg is-warn' : 'tl-tr-seg';
        const cSeg = el('span', cls, `${dict.cachePrefix} ${turn.cacheHitText}`);
        if (turn.cacheReadTitle) cSeg.title = `${dict.popCacheRead}: ${turn.cacheReadTitle}`;
        segments.push(cSeg);
      }

      if (turn.contextPctText) {
        const cls = turn.alertLevel && turn.alertLevel !== 'normal' ? `tl-tr-seg is-${turn.alertLevel}` : 'tl-tr-seg';
        const ctxSeg = el('span', cls, `${dict.ctxPrefix} ${turn.contextPctText}`);
        if (turn.contextUsedTitle) {
          ctxSeg.title = turn.contextMaxTitle
            ? `${turn.contextUsedTitle} / ${turn.contextMaxTitle}`
            : turn.contextUsedTitle;
        }
        segments.push(ctxSeg);
      }

      if (turn.retryCount > 0) {
        segments.push(el('span', 'tl-tr-seg is-warn', dict.retryTag.replace('{n}', String(turn.retryCount))));
      }
      if (turn.cacheRebuilt) {
        segments.push(el('span', 'tl-tr-seg is-warn', dict.rebuiltTag));
      }
      if (turn.subagents?.count > 0) {
        const subSeg = el('span', 'tl-tr-seg is-accent', dict.subagentTag.replace('{n}', String(turn.subagents.count)));
        if (turn.subagents.totalTitle) subSeg.title = turn.subagents.totalTitle;
        segments.push(subSeg);
      }
      if (turn.status === 'interrupted') {
        segments.push(el('span', 'tl-tr-seg is-warn', dict.interruptedTag));
      } else if (turn.status === 'failed') {
        segments.push(el('span', 'tl-tr-seg is-critical', dict.failedTag));
      }

      const nodes = [el('span', 'tl-tr-lead', '·')];
      segments.forEach((seg, idx) => {
        if (idx > 0) nodes.push(el('span', 'tl-tr-dot', '·'));
        nodes.push(seg);
      });
      entry.btnEl.replaceChildren(...nodes);
    }

    function renderPopover(entry) {
      const { turn, lang } = entry;
      const dict = RECEIPT_I18N[lang] || RECEIPT_I18N['zh-CN'];
      const pop = entry.popEl;
      pop.replaceChildren();

      const head = el('div', 'tl-pop-head');
      const titleBox = el('div', 'tl-pop-title');
      const modelTitle = Array.isArray(turn.models) && turn.models.length > 1
        ? turn.models.join(' → ')
        : turn.model || 'Unknown';
      titleBox.appendChild(el('span', 'tl-pop-model', modelTitle));
      const fullRange = formatFullDateRange(turn.startedAtMs, turn.endedAtMs, turn.isEstimatedTiming);
      if (fullRange) {
        titleBox.appendChild(el('span', 'tl-pop-time', fullRange));
      }

      let statusText = dict.statusCompleted;
      let statusCls = 'tl-tag';
      if (turn.status === 'interrupted') {
        statusText = dict.statusInterrupted;
        statusCls = 'tl-tag is-warn';
      } else if (turn.status === 'failed') {
        statusText = dict.statusFailed;
        statusCls = 'tl-tag is-critical';
      } else if (turn.source === 'transcript') {
        statusText = dict.statusOffline;
      }
      head.append(titleBox, el('span', statusCls, statusText));
      pop.appendChild(head);

      const addKv = (grid, k, v, titleText = '') => {
        const box = el('div', 'tl-kv');
        const vNode = el('span', 'tl-v', v);
        if (titleText) vNode.title = titleText;
        box.append(el('span', 'tl-k', k), vNode);
        grid.appendChild(box);
      };

      const timeGrid = el('div', 'tl-grid');
      addKv(timeGrid, dict.popWall, turn.elapsedText || '—');
      const ttftVal = turn.ttftFirstText
        ? (turn.llmCallCount > 1 && turn.ttftTotalText && turn.ttftTotalText !== turn.ttftFirstText
            ? `${turn.ttftFirstText} / Σ${turn.ttftTotalText}`
            : turn.ttftFirstText)
        : '—';
      addKv(timeGrid, dict.popTtft, ttftVal);
      const streamVal = turn.streamingSecText
        ? `${turn.streamingSecText}${turn.rateText ? ` (${turn.rateText})` : ''}`
        : turn.rateText || '—';
      addKv(timeGrid, dict.popStream, streamVal);
      addKv(timeGrid, dict.popTools, turn.toolSecText || '0.0s');
      pop.appendChild(timeGrid);

      const tokGrid = el('div', 'tl-grid');
      addKv(tokGrid, dict.popUncached, turn.uncachedText, turn.uncachedTitle);
      const cacheVal = turn.cacheHitRate !== null
        ? `${turn.cacheReadText} (${turn.cacheHitExactText})`
        : turn.cacheReadText;
      addKv(tokGrid, dict.popCacheRead, cacheVal, turn.cacheReadTitle);
      addKv(tokGrid, dict.popOutput, turn.outputText, turn.outputTitle);
      addKv(tokGrid, dict.popThinkingResp, `${turn.thinkingText} / ${turn.responseText}`);
      if (turn.cacheWrite > 0) {
        addKv(tokGrid, dict.popCacheWrite, turn.cacheWriteText);
      }
      if (turn.retryCount > 0) {
        addKv(tokGrid, dict.popRetry, `${turn.retryCount} (+${turn.retryText})`);
      }
      addKv(tokGrid, dict.popCalls, dict.popCallsUnit.replace('{n}', String(turn.llmCallCount || 1)));
      if (Array.isArray(turn.tools) && turn.tools.length > 0) {
        const toolsSummary = turn.tools.slice(0, 3).map((t) => `${t.name}×${t.count}`).join(', ');
        addKv(tokGrid, dict.popToolsUsed, toolsSummary, turn.tools.map((t) => `${t.name}×${t.count}`).join(', '));
      }
      pop.appendChild(tokGrid);

      if (turn.contextUsedText) {
        const ctxBox = el('div', 'tl-box');
        const ctxRow = el('div', 'tl-row');
        ctxRow.appendChild(el('span', 'tl-k', dict.popContext));
        const deltaPart = turn.contextDeltaText ? ` · ${turn.contextDeltaText}` : '';
        const pctPart = turn.contextExactPctText ? ` (${turn.contextExactPctText}${deltaPart})` : '';
        const maxPart = turn.contextMaxText ? ` / ${turn.contextMaxText}` : '';
        const valCls = turn.alertLevel && turn.alertLevel !== 'normal' ? `is-${turn.alertLevel}` : '';
        const ctxVal = el('span', valCls, `${turn.contextUsedText}${maxPart}${pctPart}`);
        if (turn.contextUsedTitle) {
          ctxVal.title = turn.contextMaxTitle
            ? `${turn.contextUsedTitle} / ${turn.contextMaxTitle}`
            : turn.contextUsedTitle;
        }
        ctxRow.appendChild(ctxVal);
        const bar = el('div', 'tl-bar');
        const fill = el('div', `tl-bar-fill is-${turn.alertLevel || 'normal'}`);
        fill.style.width = `${Math.max(0, Math.min(100, turn.contextUsedPercent || 0))}%`;
        bar.appendChild(fill);
        ctxBox.append(ctxRow, bar);
        pop.appendChild(ctxBox);
      }

      if (turn.subagents?.count > 0) {
        const subBox = el('div', 'tl-box');
        const subHead = el('div', 'tl-row');
        subHead.append(
          el('span', 'tl-k', dict.popSubagents.replace('{n}', String(turn.subagents.count))),
          el('span', 'tl-v', turn.subagents.totalText),
        );
        subBox.appendChild(subHead);
        for (const item of turn.subagents.items || []) {
          const line = el('div', 'tl-sub-item');
          const roleLabel = item.model ? `${item.role} (${item.model})` : item.role;
          line.append(el('span', 'tl-sub-role', roleLabel), el('span', '', item.totalText));
          subBox.appendChild(line);
        }
        pop.appendChild(subBox);
      }

      if (turn.markdownReceipt) {
        const actions = el('div', 'tl-actions');
        const copyBtn = el('button', 'tl-btn', dict.btnCopy);
        copyBtn.type = 'button';
        copyBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const ok = await copyTextSafe(turn.markdownReceipt);
          if (ok) {
            copyBtn.textContent = dict.btnCopied;
            win.setTimeout(() => {
              if (!disposed) copyBtn.textContent = dict.btnCopy;
            }, 1400);
          }
        });
        actions.appendChild(copyBtn);
        pop.appendChild(actions);
      }
    }

    function createEntry(footerRow) {
      const hostEl = doc.createElement('span');
      hostEl.className = RECEIPT_HOST_CLASS;
      hostEl.setAttribute(RECEIPT_HOST_ATTR, '1');
      hostEl.setAttribute('data-ag-no-i18n', 'true');
      hostEl.setAttribute('translate', 'no');

      const shadow = hostEl.attachShadow({ mode: 'open' });
      const style = doc.createElement('style');
      style.textContent = RECEIPT_SHADOW_CSS;

      const rootWrap = doc.createElement('div');
      rootWrap.className = 'tl-tr-root';

      const btnEl = doc.createElement('button');
      btnEl.type = 'button';
      btnEl.className = 'tl-tr-btn';

      const popEl = doc.createElement('div');
      popEl.className = 'tl-tr-pop hidden';

      rootWrap.append(btnEl, popEl);
      shadow.append(style, rootWrap);

      const entry = {
        footerRow,
        hostEl,
        rootWrap,
        btnEl,
        popEl,
        turn: null,
        lang: 'zh-CN',
        lastRenderKey: '',
        pinned: false,
        hoverOpen: false,
        hoverOpenTimer: null,
        hoverCloseTimer: null,
      };

      btnEl.addEventListener('click', (e) => {
        e.stopPropagation();
        clearTimers(entry);
        if (entry.pinned) {
          closeEntry(entry);
        } else {
          openEntry(entry, { pin: true });
        }
      });

      rootWrap.addEventListener('mouseenter', () => {
        win.clearTimeout(entry.hoverCloseTimer);
        if (!entry.pinned && !entry.hoverOpen) {
          entry.hoverOpenTimer = win.setTimeout(() => {
            openEntry(entry, { pin: false });
          }, HOVER_OPEN_DELAY_MS);
        }
      });

      rootWrap.addEventListener('mouseleave', () => {
        win.clearTimeout(entry.hoverOpenTimer);
        if (!entry.pinned && entry.hoverOpen) {
          entry.hoverCloseTimer = win.setTimeout(() => {
            closeEntry(entry);
          }, HOVER_CLOSE_DELAY_MS);
        }
      });

      return entry;
    }

    const onDocClick = (e) => {
      if (activeOpenEntry && e.target !== activeOpenEntry.hostEl && !activeOpenEntry.hostEl.contains?.(e.target)) {
        closeEntry(activeOpenEntry);
      }
    };
    const onDocKeydown = (e) => {
      if (e.key === 'Escape' && activeOpenEntry) {
        closeEntry(activeOpenEntry);
      }
    };

    doc.addEventListener('click', onDocClick);
    doc.addEventListener('keydown', onDocKeydown);

    function destroy() {
      if (disposed) return;
      disposed = true;
      doc.removeEventListener('click', onDocClick);
      doc.removeEventListener('keydown', onDocKeydown);
      for (const entry of mounted.values()) {
        clearTimers(entry);
        entry.hostEl.remove();
      }
      mounted.clear();
      activeOpenEntry = null;
    }

    function clearAll() {
      for (const [row, entry] of mounted.entries()) {
        clearTimers(entry);
        entry.hostEl.remove();
        mounted.delete(row);
      }
      activeOpenEntry = null;
    }

    function sync({ state, prefs, failCount, composerRoot }) {
      if (disposed) return;
      const enabled =
        prefs?.inlineStatus?.enabled !== false &&
        prefs?.inlineStatus?.showTurnReceipt !== false &&
        failCount < 2 &&
        Boolean(state?.ok) &&
        Boolean(state?.hasConversation) &&
        Array.isArray(state?.responseTurns) &&
        state.responseTurns.length > 0;

      if (!enabled) {
        clearAll();
        return;
      }

      const lang = prefs?.lang === 'en' ? 'en' : 'zh-CN';
      const theme = detectTheme(doc, win, state.hostTheme);
      const anchors = findAssistantFooterAnchors(doc, composerRoot);
      const pairs = alignAnchorsToResponseTurns(anchors, state.responseTurns, Date.now(), {
        isRunning: Boolean(state?.metrics?.isRunning),
      });
      const activeRows = new Set();

      for (const { anchor, turn } of pairs) {
        const row = anchor.footerRow;
        activeRows.add(row);
        let entry = mounted.get(row);
        if (!entry) {
          entry = createEntry(row);
          mounted.set(row, entry);
        }

        if (entry.hostEl.parentElement !== row) {
          if (anchor.timeEl && anchor.timeEl.parentElement === row) {
            row.insertBefore(entry.hostEl, anchor.timeEl.nextSibling);
          } else {
            row.appendChild(entry.hostEl);
          }
        }

        entry.rootWrap.setAttribute('data-theme', theme);
        entry.turn = turn;
        entry.lang = lang;
        const renderKey = `${lang}|${theme}|${turn.roundIndex}|${turn.status}|${turn.startedAtMs}|${turn.endedAtMs}|${turn.totalTokens}|${turn.contextUsedTokens}|${turn.retryCount}|${turn.subagents?.count || 0}|${turn.subagents?.totalTokens || 0}`;
        if (renderKey !== entry.lastRenderKey) {
          entry.lastRenderKey = renderKey;
          renderInlineText(entry);
        }
        if (entry.pinned || entry.hoverOpen) {
          renderPopover(entry);
        }
      }

      for (const [row, entry] of mounted.entries()) {
        if (!activeRows.has(row) || !doc.contains?.(row)) {
          if (activeOpenEntry === entry) activeOpenEntry = null;
          clearTimers(entry);
          entry.hostEl.remove();
          mounted.delete(row);
        }
      }
    }

    return { sync, clearAll, destroy };
  }

  root.__tokenLensTurnReceipt = {
    parseRelativeAgeSec,
    isRelativeAgeCompatible,
    formatLocalClockRange,
    findAssistantFooterAnchors,
    alignAnchorsToResponseTurns,
    createTurnReceiptController,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
