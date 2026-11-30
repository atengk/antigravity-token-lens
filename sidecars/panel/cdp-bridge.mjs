/**
 * CDP 桥接编排器，负责主窗口目标追踪、只读脚本注入、防风控缓存复用与偏好变更即时推送。
 *
 * @author Ateng
 * @since 2026-11-30
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpClient, discoverCdpTargets } from './cdp-client.mjs';
import { DEFAULT_INLINE_STATUS_PREFERENCES } from './store.mjs';
import { CONVERSATION_ID_RE } from './transcript.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { fmtCompact, fmtCompactTitle } = require('./units.cjs');

const DEFAULT_RECONCILE_MS = 5000;
const BINDING_NAME = '__tokenLensCall';

function sanitizeInlinePreferences(preferences = {}) {
  const inline = {
    ...DEFAULT_INLINE_STATUS_PREFERENCES,
    ...(preferences?.inlineStatus && typeof preferences.inlineStatus === 'object' ? preferences.inlineStatus : {}),
  };
  return {
    lang: preferences?.lang === 'en' ? 'en' : 'zh-CN',
    unitSystem: preferences?.unitSystem || 'auto',
    warnAt: Number.isFinite(Number(preferences?.warnAt)) ? Number(preferences.warnAt) : 70,
    criticalAt: Number.isFinite(Number(preferences?.criticalAt)) ? Number(preferences.criticalAt) : 85,
    inlineStatus: {
      enabled: inline.enabled !== false,
      showRate: inline.showRate !== false,
      showUsage: inline.showUsage !== false,
      showContext: inline.showContext !== false,
      showQuota: inline.showQuota !== false,
      cdpPort: Number.isInteger(inline.cdpPort) ? inline.cdpPort : null,
    },
  };
}

function buildCompactQuotaSummary(quota) {
  if (!quota?.available || !Array.isArray(quota.groups) || quota.groups.length === 0) {
    return {
      available: false,
      activeGroupName: null,
      activeMatchKind: 'none',
      alertLevel: 'normal',
      updatedAt: null,
      buckets: [],
    };
  }

  const activeGroup =
    (Number.isInteger(quota.activeGroupIndex) && quota.groups[quota.activeGroupIndex]) ||
    quota.groups.find((g) => g.isActive) ||
    quota.groups[0];

  const rawBuckets = Array.isArray(activeGroup?.buckets) ? activeGroup.buckets : [];
  const fiveHour = rawBuckets.find((b) => String(b?.window || '').toLowerCase() === '5h');
  const weekly = rawBuckets.find((b) => String(b?.window || '').toLowerCase() === 'weekly');
  const picked = [];
  if (fiveHour) picked.push(fiveHour);
  if (weekly) picked.push(weekly);
  if (picked.length === 0) {
    picked.push(...rawBuckets.slice(0, 2));
  }

  return {
    available: true,
    activeGroupName: activeGroup?.displayName || 'Quota',
    activeMatchKind: quota.activeMatchKind || 'fallback',
    alertLevel: activeGroup?.alertLevel || 'normal',
    updatedAt: quota.updatedAt || null,
    buckets: picked.map((b) => ({
      bucketId: b.bucketId || '',
      displayName: b.displayName || b.window || '',
      window: String(b.window || '').toLowerCase(),
      remainingPct: typeof b.remainingPct === 'number' && Number.isFinite(b.remainingPct) ? b.remainingPct : null,
      usedPct: typeof b.usedPct === 'number' && Number.isFinite(b.usedPct) ? b.usedPct : null,
      alertLevel: b.alertLevel || 'normal',
      isIdleFull: Boolean(b.isIdleFull),
      resetTime: b.resetTime || null,
      resetsInSec: typeof b.resetsInSec === 'number' && Number.isFinite(b.resetsInSec) ? b.resetsInSec : null,
      willDepleteBeforeReset: Boolean(b.willDepleteBeforeReset),
    })),
  };
}

/**
 * 组装供输入框内嵌状态栏消费的轻量脱敏视图模型（遵循 ADR-0007 单位分流）。
 *
 * @param {object} [params] 原始输入参数
 * @param {string|null} [params.cascadeId=null] 当前窗口活跃会话 ID
 * @param {string|null} [params.composerModel=null] 输入框模型选择器显示名
 * @param {object|null} [params.snapshot=null] PanelService 会话快照
 * @param {object|null} [params.quota=null] PanelService 账号配额快照
 * @param {object|null} [params.usageStats=null] PanelService 当日周期用量汇总
 * @param {object} [params.preferences={}] 用户偏好配置（将被强制脱敏）
 * @param {{ mode?: string }|null} [params.hostTheme=null] 宿主主题配置
 * @return {object}
 */
export function buildInlineStatePayload({
  cascadeId = null,
  composerModel = null,
  snapshot = null,
  quota = null,
  usageStats = null,
  preferences = {},
  hostTheme = null,
} = {}) {
  const safePrefs = sanitizeInlinePreferences(preferences);
  const unitOpts = { lang: safePrefs.lang, unitSystem: safePrefs.unitSystem };
  const hasConversation = Boolean(cascadeId && snapshot && !snapshot.empty && !snapshot.notFound);
  const rawDaily = usageStats?.selected?.totalTokens;
  const dailyTotalTokens = typeof rawDaily === 'number' && Number.isFinite(rawDaily) ? rawDaily : null;

  let metrics = null;
  if (hasConversation) {
    const conv = snapshot.conversation || {};
    const ctx = snapshot.context || {};
    const tp = snapshot.throughput || {};
    const tm = snapshot.timing || {};
    const ch = snapshot.cache || {};
    const tot = snapshot.totals || {};
    const subTokens = tot.subagents?.totalTokens ?? 0;
    const rawSession = tot.grand?.totalTokens;
    const sessionTotalTokens = typeof rawSession === 'number' && Number.isFinite(rawSession) ? rawSession : null;

    metrics = {
      conversationId: conv.id || cascadeId,
      model: conv.model || composerModel || null,
      isRunning: Boolean(conv.isRunning),
      source: snapshot.source || 'rpc',
      usedTokens: ctx.usedTokens ?? null,
      maxTokens: ctx.maxTokens ?? null,
      // 上下文容量严格采用国际 K/M 规格单位，会话/当日累计与子代理累计遵循 Display Unit System（ADR-0007）
      usedText: fmtCompact(ctx.usedTokens, { unitSystem: 'intl' }),
      maxText: fmtCompact(ctx.maxTokens, { unitSystem: 'intl' }),
      usedExactTitle: fmtCompactTitle(ctx.usedTokens, { unitSystem: 'intl', includeContrast: false }),
      maxExactTitle: fmtCompactTitle(ctx.maxTokens, { unitSystem: 'intl', includeContrast: false }),
      usedPercent: typeof ctx.usedPercent === 'number' && Number.isFinite(ctx.usedPercent) ? ctx.usedPercent : null,
      alertLevel: ctx.alertLevel || 'normal',
      usedSource: ctx.usedSource || 'unknown',
      latestRate: typeof tp.latestStreamingTps === 'number' && Number.isFinite(tp.latestStreamingTps) ? tp.latestStreamingTps : null,
      avgRate: typeof tp.avgStreamingTps === 'number' && Number.isFinite(tp.avgStreamingTps) ? tp.avgStreamingTps : null,
      isEstimatedRate: snapshot.source === 'transcript',
      latestTtftSec: typeof tp.latestTtftSec === 'number' && Number.isFinite(tp.latestTtftSec) ? tp.latestTtftSec : null,
      avgTtftSec: typeof tm.avgTtftSec === 'number' && Number.isFinite(tm.avgTtftSec) ? tm.avgTtftSec : null,
      cacheHitRate: typeof ch.cumulativeHitRate === 'number' && Number.isFinite(ch.cumulativeHitRate) ? ch.cumulativeHitRate : null,
      latestCacheHitRate: typeof ch.latestHitRate === 'number' && Number.isFinite(ch.latestHitRate) ? ch.latestHitRate : null,
      sessionTotalTokens,
      sessionText: sessionTotalTokens !== null ? fmtCompact(sessionTotalTokens, unitOpts) : null,
      sessionTitle: sessionTotalTokens !== null ? fmtCompactTitle(sessionTotalTokens, unitOpts) : '',
      subagentCount: Number(tot.subagentCount) || 0,
      subagentTotalTokens: subTokens,
      subagentsText: fmtCompact(subTokens, unitOpts),
      subagentsTitle: fmtCompactTitle(subTokens, unitOpts),
    };
  }

  return {
    ok: true,
    hasConversation,
    cascadeId: hasConversation ? metrics.conversationId : null,
    composerModel: composerModel || null,
    hostTheme: { mode: hostTheme?.mode || snapshot?.hostTheme?.mode || 'system' },
    preferences: safePrefs,
    metrics,
    usage: {
      dailyTotalTokens,
      dailyText: dailyTotalTokens !== null ? fmtCompact(dailyTotalTokens, unitOpts) : null,
      dailyTitle: dailyTotalTokens !== null ? fmtCompactTitle(dailyTotalTokens, unitOpts) : '',
    },
    quota: buildCompactQuotaSummary(quota),
  };
}

/**
 * 管理 Sidecar 与 Antigravity 主窗口之间的 CDP 连接池、注入生命周期与只读数据桥。
 */
export class CdpBridge {
  #panelService;
  #productName;
  #pollIntervalMs;
  #discoverFn;
  #connectFn;
  #getHostThemeFn;
  #scriptSource;
  #sessions = new Map();
  #attaching = new Set();
  #timer = null;
  #running = false;
  #reconciling = null;
  #status = {
    enabled: true,
    connected: false,
    port: null,
    source: null,
    targetCount: 0,
    lastSyncAt: null,
    lastError: null,
  };

  /**
   * @param {object} deps 桥接器依赖
   * @param {object} deps.panelService PanelService 实例
   * @param {string} [deps.productName='antigravity'] 产品目录名
   * @param {number} [deps.pollIntervalMs=5000] 窗口巡检协调周期毫秒数
   * @param {string} [deps.inlineScriptSource] 可选内嵌脚本源码（主要用于单测注入）
   * @param {string} [deps.inlineScriptPath] 内嵌脚本文件路径
   * @param {Function} [deps.discoverFn] CDP 目标发现函数
   * @param {Function} [deps.connectFn] WebSocket 连接工厂
   * @param {Function} [deps.getHostThemeFn] 读取宿主主题的函数
   */
  constructor({
    panelService,
    productName = 'antigravity',
    pollIntervalMs = DEFAULT_RECONCILE_MS,
    inlineScriptSource = null,
    inlineScriptPath = join(__dirname, 'inline-composer.js'),
    discoverFn = discoverCdpTargets,
    connectFn = CdpClient.connect,
    getHostThemeFn = null,
  }) {
    this.#panelService = panelService;
    this.#productName = productName;
    this.#pollIntervalMs = pollIntervalMs;
    this.#discoverFn = discoverFn;
    this.#connectFn = connectFn;
    this.#getHostThemeFn = getHostThemeFn;
    this.#scriptSource =
      typeof inlineScriptSource === 'string'
        ? inlineScriptSource
        : readFileSync(inlineScriptPath, 'utf8');
  }

  /**
   * 获取脱敏后的 CDP 连接状态摘要（供面板设置页展示）。
   *
   * @return {object}
   */
  getStatus() {
    return {
      ...this.#status,
      targetCount: this.#sessions.size,
      connected: this.#sessions.size > 0,
    };
  }

  /**
   * 启动后台目标协调循环（首次立即协调，未开调试端口时静默降级）。
   */
  start() {
    if (this.#running) return;
    this.#running = true;
    void this.reconcileOnce().catch((err) => {
      this.#recordError('CDP initial reconcile failed', err);
    });
    this.#timer = setInterval(() => {
      if (!this.#running) return;
      void this.reconcileOnce().catch((err) => {
        this.#recordError('CDP periodic reconcile failed', err);
      });
    }, this.#pollIntervalMs);
    if (typeof this.#timer.unref === 'function') {
      this.#timer.unref();
    }
  }

  /**
   * 停止协调循环并关闭全部 CDP 会话。
   */
  stop() {
    this.#running = false;
    if (this.#timer) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
    this.#closeAllSessions();
  }

  /**
   * 偏好配置变更后立即广播至已挂载页面，并按需停用或切换调试端口重连。
   *
   * @return {Promise<void>}
   */
  async notifyPreferencesChanged() {
    const prefs = await this.#panelService.getPreferences();
    const safePrefs = sanitizeInlinePreferences(prefs);
    this.#status.enabled = safePrefs.inlineStatus.enabled;

    if (!safePrefs.inlineStatus.enabled) {
      await this.#broadcastPreferences(safePrefs);
      this.#closeAllSessions();
      return;
    }

    const portMismatch =
      (safePrefs.inlineStatus.cdpPort !== null && safePrefs.inlineStatus.cdpPort !== this.#status.port) ||
      (safePrefs.inlineStatus.cdpPort === null && this.#status.source === 'preference');

    if (portMismatch && this.#sessions.size > 0) {
      this.#closeAllSessions();
    }

    if (this.#sessions.size === 0) {
      await this.reconcileOnce();
      return;
    }

    await this.#broadcastPreferences(safePrefs);
  }

  async #broadcastPreferences(safePrefs) {
    if (this.#sessions.size === 0) return;
    const expr = `typeof window.__tokenLensNotifyPrefs === 'function' && window.__tokenLensNotifyPrefs(${JSON.stringify(safePrefs)});`;
    await Promise.allSettled(
      [...this.#sessions.values()].map((client) =>
        client.send('Runtime.evaluate', { expression: expr, returnByValue: false }).catch((err) => {
          this.#recordError('CDP broadcast prefs failed', err);
        }),
      ),
    );
  }

  /**
   * 执行单轮 CDP 端口探测、失效会话清理及新窗口注入。
   *
   * @return {Promise<object>}
   */
  async reconcileOnce() {
    if (this.#reconciling) return this.#reconciling;
    this.#reconciling = this.#doReconcile().finally(() => {
      this.#reconciling = null;
    });
    return this.#reconciling;
  }

  async #doReconcile() {
    const prefs = await this.#panelService.getPreferences();
    const safePrefs = sanitizeInlinePreferences(prefs);
    this.#status.enabled = safePrefs.inlineStatus.enabled;

    if (!safePrefs.inlineStatus.enabled) {
      this.#closeAllSessions();
      this.#status.lastSyncAt = new Date().toISOString();
      this.#status.lastError = null;
      return this.getStatus();
    }

    try {
      const discovery = await this.#discoverFn({
        explicitPort: safePrefs.inlineStatus.cdpPort,
        productName: this.#productName,
      });

      this.#status.port = discovery.port || null;
      this.#status.source = discovery.source || null;
      this.#status.lastSyncAt = new Date().toISOString();
      this.#status.lastError = null;

      if (!discovery.port || !Array.isArray(discovery.targets)) {
        this.#closeAllSessions();
        return this.getStatus();
      }

      const activeIds = new Set(discovery.targets.map((t) => t.id).filter(Boolean));
      for (const [id, client] of this.#sessions.entries()) {
        if (!activeIds.has(id) || client.isClosed) {
          client.close();
          this.#sessions.delete(id);
        }
      }

      for (const target of discovery.targets) {
        if (!target?.id || this.#sessions.has(target.id) || this.#attaching.has(target.id)) continue;
        await this.#attachTarget(target);
      }
    } catch (err) {
      this.#status.lastError = err instanceof Error ? err.message : String(err || 'CDP discovery error');
    }

    return this.getStatus();
  }

  async #attachTarget(target) {
    this.#attaching.add(target.id);
    try {
      const client = await this.#connectFn(target.webSocketDebuggerUrl);
      this.#sessions.set(target.id, client);

      client.on('close', () => {
        if (this.#sessions.get(target.id) === client) {
          this.#sessions.delete(target.id);
        }
      });

      client.on('event', (evt) => {
        if (evt.method === 'Runtime.bindingCalled' && evt.params?.name === BINDING_NAME) {
          void this.#handleBindingCall(client, evt.params.payload);
        }
      });

      await client.send('Runtime.enable');
      await client.send('Page.enable');
      await client.send('Runtime.addBinding', { name: BINDING_NAME });
      await client.send('Page.addScriptToEvaluateOnNewDocument', { source: this.#scriptSource });
      await client.send('Runtime.evaluate', { expression: this.#scriptSource, returnByValue: false });
    } catch (err) {
      const stale = this.#sessions.get(target.id);
      if (stale) {
        stale.close();
        this.#sessions.delete(target.id);
      }
      this.#status.lastError = err instanceof Error ? err.message : String(err || 'CDP attach error');
    } finally {
      this.#attaching.delete(target.id);
    }
  }

  async #handleBindingCall(client, rawPayload) {
    let parsed;
    try {
      parsed = JSON.parse(String(rawPayload || '{}'));
    } catch {
      return;
    }

    const reqId = typeof parsed?.reqId === 'string' ? parsed.reqId.slice(0, 64) : '';
    if (!reqId) return;

    let responsePayload;
    try {
      // 仅允许只读状态拉取，严禁在页面绑定中暴露写配置或告警测试能力
      if (parsed?.action !== 'getInlineState') {
        responsePayload = { ok: false, error: 'forbidden_action' };
      } else {
        responsePayload = await this.#resolveInlineState(parsed);
      }
    } catch (err) {
      responsePayload = {
        ok: false,
        error: err instanceof Error ? err.message : String(err || 'Inline state error'),
      };
    }

    if (client.isClosed) return;
    const expr = `typeof window.__tokenLensResolve === 'function' && window.__tokenLensResolve(${JSON.stringify(reqId)}, ${JSON.stringify(responsePayload)});`;
    await client.send('Runtime.evaluate', { expression: expr, returnByValue: false }).catch((err) => {
      this.#recordError('CDP resolve callback failed', err);
    });
  }

  #recordError(context, err) {
    const msg = err instanceof Error ? err.message : String(err || 'Unknown CDP error');
    this.#status.lastError = msg;
    console.warn(`[token-lens] ${context}: ${msg}`);
  }

  async #resolveInlineState(req) {
    const rawCascadeId = typeof req?.cascadeId === 'string' ? req.cascadeId.trim() : '';
    const cascadeId = CONVERSATION_ID_RE.test(rawCascadeId) ? rawCascadeId : null;
    const composerModel =
      typeof req?.composerModel === 'string' && req.composerModel.trim()
        ? req.composerModel.trim().slice(0, 120)
        : null;

    const preferences = await this.#panelService.getPreferences();
    let snapshot = null;
    if (cascadeId) {
      snapshot = await this.#panelService.getSnapshot({ conversationId: cascadeId, force: false });
    }

    const snapModel = snapshot?.conversation?.model || null;
    const snapModelKey = snapshot?.conversation?.modelKey || null;
    const quotaModel = composerModel || snapModel;
    const quotaModelKey = composerModel && snapModel && composerModel !== snapModel ? null : snapModelKey;

    const [quota, usageStats, hostTheme] = await Promise.all([
      // 严格复用 ls-client 与 usage-ledger 既有缓存，绝不从高频页面轮询绕过 TTL 强刷
      this.#panelService.getQuota({ model: quotaModel, modelKey: quotaModelKey, force: false }),
      typeof this.#panelService.getUsageStats === 'function'
        ? this.#panelService.getUsageStats({ period: 'day', force: false }).catch(() => null)
        : Promise.resolve(null),
      snapshot?.hostTheme
        ? Promise.resolve(snapshot.hostTheme)
        : this.#getHostThemeFn
          ? Promise.resolve(this.#getHostThemeFn()).catch(() => ({ mode: 'system' }))
          : Promise.resolve({ mode: 'system' }),
    ]);

    return buildInlineStatePayload({
      cascadeId,
      composerModel,
      snapshot,
      quota,
      usageStats,
      preferences,
      hostTheme,
    });
  }

  #closeAllSessions() {
    for (const client of this.#sessions.values()) {
      client.close();
    }
    this.#sessions.clear();
    this.#status.connected = false;
    this.#status.targetCount = 0;
  }
}
