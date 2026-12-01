/**
 * Token Lens Sidecar 主入口，负责兼容加载 sidecar_sdk、编排双源快照服务与挂载 HTTP 路由。
 *
 * @author Ateng
 * @since 2026-11-16
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LanguageServerClient, buildSummaryMark } from './ls-client.mjs';
import {
  computeMetricsFromProjection,
  computeMetricsFromTranscript,
  finalizeSnapshot,
} from './metrics.mjs';
import { QuotaHistoryStore, computeQuotaSnapshot } from './quota.mjs';
import { PreferencesStore, readHostThemeMode, redactPreferences, resolvePlatformPaths } from './store.mjs';
import { UsageLedgerStore, aggregateUsageByPeriod } from './usage-ledger.mjs';
import { AvailabilityWatchdog } from './watchdog.mjs';
import { CdpBridge } from './cdp-bridge.mjs';
import {
  CONVERSATION_ID_RE,
  listLocalConversations,
  readLocalConversation,
} from './transcript.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MAX_SUBAGENT_FANOUT = 16;

const STATIC_ASSETS = {
  '/styles.css': { file: 'styles.css', contentType: 'text/css; charset=utf-8' },
  '/units.js': { file: 'units.cjs', contentType: 'application/javascript; charset=utf-8' },
  '/app.js': { file: 'app.js', contentType: 'application/javascript; charset=utf-8' },
};

/**
 * 兼容 Windows NODE_PATH 解析规则加载 sidecar_sdk。
 *
 * @return {Promise<{ SidecarApp: Function, Response: Function }>}
 */
export async function loadSidecarSdk() {
  try {
    return await import('sidecar_sdk');
  } catch (err) {
    if (err?.code !== 'ERR_MODULE_NOT_FOUND') throw err;
    const req = createRequire(import.meta.url);
    const resolved = req.resolve('sidecar_sdk');
    return import(pathToFileURL(resolved).href);
  }
}

/**
 * 面板核心数据编排服务，独立于 HTTP 容器便于单元测试与多源切换。
 */
export class PanelService {
  #lsClient;
  #prefs;
  #paths;
  #quotaHistory;
  #usageLedger;
  #watchdog;
  #cdpBridge = null;
  #prefRevision = 1;
  #lastRpcError = null;
  #uiIntentSeq = 0;
  #pendingUiIntent = null;
  #uiIntentWaiters = new Set();

  /**
   * @param {object} deps 服务依赖
   * @param {LanguageServerClient} deps.lsClient LS 客户端实例
   * @param {PreferencesStore} deps.prefs 偏好存储实例
   * @param {object} deps.paths 解析后的路径配置
   * @param {QuotaHistoryStore} [deps.quotaHistory] 配额历史采样存储
   * @param {UsageLedgerStore} [deps.usageLedger] 全量周期用量账本存储
   * @param {AvailabilityWatchdog} [deps.watchdog] 后台可用性巡检器
   */
  constructor({ lsClient, prefs, paths, quotaHistory = null, usageLedger = null, watchdog = null }) {
    this.#lsClient = lsClient;
    this.#prefs = prefs;
    this.#paths = paths;
    this.#quotaHistory = quotaHistory || (paths?.dataDir ? new QuotaHistoryStore(paths.dataDir) : null);
    this.#usageLedger =
      usageLedger ||
      (paths?.dataDir
        ? new UsageLedgerStore({ dataDir: paths.dataDir, appDataCandidates: paths.appDataCandidates || [] })
        : null);
    this.#watchdog = watchdog;
  }

  /**
   * 读取脱敏后的偏好配置（掩码隐藏告警通道密钥与完整 URL）。
   *
   * @return {Promise<object>}
   */
  async getPreferences() {
    const raw = await this.#prefs.load();
    return redactPreferences(raw);
  }

  /**
   * 更新偏好配置、同步巡检器运行时参数并刷新 ETag 版本戳。
   *
   * @param {object} patch 待更新偏好字段
   * @return {Promise<object>} 脱敏后的最新偏好配置
   */
  async updatePreferences(patch) {
    const updated = await this.#prefs.update(patch);
    this.#prefRevision++;
    this.#watchdog?.updateConfig(updated.watchdog, { lang: updated.lang });
    try {
      await this.#cdpBridge?.notifyPreferencesChanged();
    } catch (err) {
      console.warn('[token-lens] CDP preference sync failed:', err?.message || err);
    }
    return redactPreferences(updated);
  }

  /**
   * 绑定 CDP 桥接器实例以便偏好更新与状态查询联动。
   *
   * @param {CdpBridge|null} bridge CDP 桥接器
   */
  setCdpBridge(bridge) {
    this.#cdpBridge = bridge;
  }

  /**
   * 读取宿主全局主题偏好（白名单安全读取）。
   *
   * @return {Promise<{ mode: 'dark'|'light'|'system' }>}
   */
  getHostTheme() {
    return readHostThemeMode(this.#paths.configFile);
  }

  /**
   * 获取当前 CDP 内嵌状态栏连接状态摘要。
   *
   * @return {object}
   */
  getCdpStatus() {
    return this.#cdpBridge
      ? this.#cdpBridge.getStatus()
      : {
          enabled: true,
          connected: false,
          port: null,
          source: null,
          targetCount: 0,
          lastSyncAt: null,
          lastError: null,
        };
  }

  /**
   * 登记一次性面板 UI 导航意图（如由主窗口跳转打开设置页签）并立刻唤醒挂起的前端监听。
   *
   * @param {{ type?: string, tab?: string, ttlMs?: number }} [params] 导航参数
   * @return {{ id: number, type: string, tab: string, expiresAt: number }}
   */
  requestUiIntent({ type = 'openSettings', tab = 'inline', ttlMs = 15000 } = {}) {
    const validTab = tab === 'watchdog' || tab === 'context' ? tab : 'inline';
    const intent = {
      id: ++this.#uiIntentSeq,
      type: type === 'openSettings' ? 'openSettings' : 'openSettings',
      tab: validTab,
      expiresAt: Date.now() + Math.max(1000, Math.min(60000, Number(ttlMs) || 15000)),
    };
    this.#pendingUiIntent = intent;
    for (const notify of [...this.#uiIntentWaiters]) {
      notify();
    }
    return { ...intent };
  }

  /**
   * 获取或长轮询等待待处理的一次性 UI 导航意图（仅消费一次即清除）。
   *
   * @param {{ afterId?: number, waitMs?: number }} [params] 轮询游标与超时时长
   * @return {Promise<{ intent: object|null }>}
   */
  waitForUiIntent({ afterId = 0, waitMs = 0 } = {}) {
    const tryConsume = () => {
      const cur = this.#pendingUiIntent;
      if (!cur) return null;
      if (cur.expiresAt <= Date.now()) {
        this.#pendingUiIntent = null;
        return null;
      }
      if (cur.id <= afterId) return null;
      this.#pendingUiIntent = null;
      return { ...cur };
    };

    const immediate = tryConsume();
    if (immediate || waitMs <= 0) {
      return Promise.resolve({ intent: immediate });
    }

    const boundedMs = Math.max(100, Math.min(10000, Number(waitMs) || 8000));
    return new Promise((resolve) => {
      let settled = false;
      const done = (intent) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.#uiIntentWaiters.delete(onSignal);
        resolve({ intent });
      };
      const onSignal = () => {
        const next = tryConsume();
        if (next) done(next);
      };
      const timer = setTimeout(() => done(null), boundedMs);
      if (typeof timer.unref === 'function') timer.unref();
      this.#uiIntentWaiters.add(onSignal);
    });
  }

  /**
   * 尝试通过 CDP 向匹配的主窗口聊天输入框安全填入 `/compact`。
   *
   * @param {{ conversationId?: string|null }} [params] 目标会话线索
   * @return {Promise<{ ok: boolean, mode?: string, reason?: string }>}
   */
  async insertCompactInHost({ conversationId = null } = {}) {
    if (!this.#cdpBridge || typeof this.#cdpBridge.insertCompact !== 'function') {
      return { ok: false, reason: 'cdp_unavailable' };
    }
    return this.#cdpBridge.insertCompact({ conversationId });
  }

  /**
   * 获取后台可用性巡检实时状态与最近 20 条脱敏告警回执。
   *
   * @return {object}
   */
  getWatchdogStatus() {
    return this.#watchdog
      ? this.#watchdog.getStatus()
      : {
          enabled: false,
          running: false,
          initialized: false,
          lsHealthy: true,
          lastPollAt: null,
          lastQuotaPollAt: null,
          channelCount: 0,
          enabledChannelCount: 0,
          activeIncidents: [],
          recentDeliveries: [],
        };
  }

  /**
   * 立即发送一次告警通道连通性测试通知。
   *
   * @param {{ channelId?: string|null, channel?: object|null }} [params] 测试目标
   * @return {Promise<{ ok: boolean, error: string|null, results: Array<object> }>}
   */
  async testWatchdogChannel({ channelId = null, channel = null } = {}) {
    if (!this.#watchdog) {
      return { ok: false, error: 'watchdog_unavailable', results: [] };
    }
    return this.#watchdog.sendTestAlert({ channelId, channel });
  }

  /**
   * 获取在线账号级配额与速率预警快照；仅在线 RPC 可用时返回，离线状态严格屏蔽过期历史余额。
   *
   * @param {{ model?: string|null, modelKey?: string|null, force?: boolean }} [params] 查询参数
   * @return {Promise<object>}
   */
  async getQuota({ model = null, modelKey = null, force = false } = {}) {
    try {
      const quotaPayload = await this.#lsClient.getQuotaSummary({ force });
      const historyByBucket = this.#quotaHistory
        ? await this.#quotaHistory.recordAndLoad(quotaPayload.groups)
        : {};
      const currentModel = model || modelKey ? { display: model, key: modelKey } : null;
      const snapshot = computeQuotaSnapshot({ quotaPayload, historyByBucket, currentModel });
      if (snapshot.available && typeof this.#lsClient.getAccountProfile === 'function') {
        const account = await this.#lsClient.getAccountProfile(false).catch(() => null);
        if (account) snapshot.account = account;
      }
      return snapshot;
    } catch (err) {
      return {
        available: false,
        reason: 'rpc_unavailable',
        error: err instanceof Error ? err.message : String(err || 'RPC unavailable'),
      };
    }
  }

  /**
   * 获取脱敏后的本机 UI 账号概览标识（仅内存读取，绝不落盘或外发）。
   *
   * @return {Promise<object|null>}
   */
  async getAccountProfile() {
    if (typeof this.#lsClient?.getAccountProfile !== 'function') return null;
    return this.#lsClient.getAccountProfile(false).catch(() => null);
  }

  /**
   * 获取在线模型目录（带长 TTL 缓存且失败自动降级空数组）。
   *
   * @return {Promise<Array<object>>}
   */
  async getModelCatalog() {
    if (typeof this.#lsClient?.getModelCatalog !== 'function') return [];
    return this.#lsClient.getModelCatalog().catch(() => []);
  }

  /**
   * 获取指定周期（日/周/月/年/全部）的全量 Token 用量统计，使用增量持久化账本避免全盘重扫。
   *
   * @param {{ period?: string, targetKey?: string|null, force?: boolean }} [params] 查询参数
   * @return {Promise<object>}
   */
  async getUsageStats({ period = 'day', targetKey = null, force = false } = {}) {
    if (!this.#usageLedger) {
      return aggregateUsageByPeriod({ conversations: {} }, { period, targetKey });
    }
    const [ledgerDoc, summaries] = await Promise.all([
      this.#usageLedger.sync({ force }),
      this.#lsClient.getSummaries(false).catch(() => ({})),
    ]);
    const onlineMeta = {};
    for (const [id, s] of Object.entries(summaries || {})) {
      const tm = s?.trajectoryMetadata || {};
      onlineMeta[id] = {
        parentId: tm.parentConversationId || null,
        title: typeof s?.summary === 'string' && s.summary.trim() ? s.summary.trim() : null,
      };
    }
    return aggregateUsageByPeriod(ledgerDoc, { period, targetKey, onlineMeta });
  }

  /**
   * 获取可切换的历史与当前会话列表（主会话为主，附带子代理计数与后台并发运行状态）。
   *
   * @param {string|null} currentId 当前焦点会话 ID
   * @return {Promise<{ currentId: string|null, source: string, items: object[], activeRunningOthers: object[] }>}
   */
  async getConversations(currentId) {
    try {
      const summaries = await this.#lsClient.getSummaries(false);
      const childCount = new Map();

      for (const [id, s] of Object.entries(summaries)) {
        const tm = s?.trajectoryMetadata || {};
        const parent = tm.parentConversationId;
        if (parent && id !== parent) {
          childCount.set(parent, (childCount.get(parent) || 0) + 1);
        }
      }

      const items = [];
      for (const [id, s] of Object.entries(summaries)) {
        const tm = s?.trajectoryMetadata || {};
        // 主列表隐藏派生子代理，除非它正好是当前正在查看的会话
        if (tm.parentConversationId && id !== currentId) continue;

        items.push({
          id,
          title: String(s?.summary || tm?.subagentSpec?.role || id.slice(0, 8)),
          status: String(s?.status || 'IDLE'),
          updatedAt: s?.lastModifiedTime || s?.createdTime || null,
          stepCount: Number(s?.stepCount) || 0,
          subagentCount: childCount.get(id) || 0,
          isSubagent: Boolean(tm.parentConversationId),
          source: 'rpc',
        });
      }

      items.sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0));
      const sliced = items.slice(0, 50);
      const activeRunningOthers = sliced
        .filter((it) => it.id !== currentId && /RUNNING|RETRY/i.test(it.status))
        .map(({ id, title, status }) => ({ id, title, status }));
      return { currentId: currentId || null, source: 'rpc', items: sliced, activeRunningOthers };
    } catch {
      const items = await listLocalConversations(this.#paths.appDataCandidates, 50);
      return { currentId: currentId || null, source: 'transcript', items, activeRunningOthers: [] };
    }
  }

  /**
   * 获取目标会话完整或增量 ETag 快照（优先 RPC，自动降级至 transcript.jsonl）。
   *
   * @param {{ conversationId: string|null, etag?: string|null, force?: boolean }} params 查询参数
   * @return {Promise<object>}
   */
  async getSnapshot({ conversationId, etag = null, force = false }) {
    const preferences = redactPreferences(await this.#prefs.load());
    const hostTheme = await readHostThemeMode(this.#paths.configFile);

    if (!conversationId || !CONVERSATION_ID_RE.test(conversationId)) {
      return {
        empty: true,
        conversationId: conversationId || null,
        preferences,
        hostTheme,
      };
    }

    try {
      const snapshot = await this.#buildRpcSnapshot(conversationId, preferences, etag, force);
      this.#lastRpcError = null;
      return { ...snapshot, preferences, hostTheme };
    } catch (err) {
      const rpcError = err instanceof Error ? err.message : String(err || 'RPC unavailable');
      if (this.#lastRpcError !== rpcError) {
        this.#lastRpcError = rpcError;
        console.warn(`[token-lens] RPC snapshot fallback to transcript (${conversationId}): ${rpcError}`);
      }
      const local = await readLocalConversation(this.#paths.appDataCandidates, conversationId);
      if (!local) {
        return {
          notFound: true,
          conversationId,
          rpcError,
          preferences,
          hostTheme,
        };
      }
      const nextEtag = `tr|${conversationId}|${local.mtimeMs}|${local.size}|${this.#prefRevision}|${hostTheme.mode}`;
      if (!force && etag && etag === nextEtag) {
        return { unchanged: true, etag: nextEtag, conversationId };
      }

      const primary = computeMetricsFromTranscript(conversationId, local, preferences);
      const subIds = this.#collectLocalSubagentIds(local, conversationId);
      const subagentSummaries = await this.#loadLocalSubagents(subIds, preferences);
      const snapshot = finalizeSnapshot(primary, subagentSummaries, {
        lang: preferences.lang,
        unitSystem: preferences.unitSystem,
      });
      return { ...snapshot, rpcError, etag: nextEtag, preferences, hostTheme };
    }
  }

  async #buildRpcSnapshot(conversationId, preferences, clientEtag, force) {
    let summaries = await this.#lsClient.getSummaries(force);
    let targetSummary = summaries[conversationId];
    if (!targetSummary && !force) {
      summaries = await this.#lsClient.getSummaries(true);
      targetSummary = summaries[conversationId];
    }
    if (!targetSummary) {
      throw new Error('Summary missing for conversation');
    }

    const childEntries = Object.entries(summaries)
      .filter(([id, s]) => {
        if (id === conversationId) return false;
        const tm = s?.trajectoryMetadata || {};
        return tm.parentConversationId === conversationId || tm.rootConversationId === conversationId;
      })
      .sort((a, b) => Date.parse(b[1]?.lastModifiedTime || 0) - Date.parse(a[1]?.lastModifiedTime || 0));

    const cappedChildren = childEntries.slice(0, MAX_SUBAGENT_FANOUT);
    const nextEtag = [
      'rpc',
      conversationId,
      buildSummaryMark(targetSummary),
      ...cappedChildren.map(([id, s]) => `${id}:${buildSummaryMark(s)}`),
      this.#prefRevision,
    ].join('|');

    if (!force && clientEtag && clientEtag === nextEtag) {
      return { unchanged: true, etag: nextEtag, conversationId };
    }

    const modelCatalogPromise =
      typeof this.#lsClient.getModelCatalog === 'function'
        ? this.#lsClient.getModelCatalog().catch(() => [])
        : Promise.resolve([]);

    const [modelCatalog, primaryProj, ...childProjs] = await Promise.all([
      modelCatalogPromise,
      this.#lsClient.getProjection(conversationId, { summary: targetSummary, force }),
      ...cappedChildren.map(([id, s]) =>
        this.#lsClient.getProjection(id, { summary: s, force }).catch(() => null),
      ),
    ]);

    const primary = computeMetricsFromProjection(conversationId, primaryProj, preferences, { modelCatalog });
    const subagentSummaries = [];

    for (let i = 0; i < cappedChildren.length; i++) {
      const [subId, subSummary] = cappedChildren[i];
      const subProj = childProjs[i];
      const tm = subSummary?.trajectoryMetadata || {};
      const spec = tm.subagentSpec || {};
      const role = spec.role || subSummary?.summary || subId.slice(0, 8);
      const typeName = spec.typeName || tm?.agentScript?.name || 'subagent';

      if (subProj) {
        const m = computeMetricsFromProjection(subId, subProj, preferences, { modelCatalog });
        subagentSummaries.push({
          id: subId,
          parentId: tm.parentConversationId || conversationId,
          role,
          typeName,
          status: m.conversation.status,
          isRunning: m.conversation.isRunning,
          model: m.conversation.model,
          contextUsed: m.context.usedTokens,
          contextMax: m.context.maxTokens,
          contextPercent: m.context.usedPercent,
          totalTokens: m.mainTotals.totalTokens,
          uncachedInput: m.mainTotals.uncachedInput,
          cacheRead: m.mainTotals.cacheRead,
          output: m.mainTotals.output,
          cacheHitRate: m.cache.cumulativeHitRate,
          avgStreamingTps: m.throughput.avgStreamingTps,
          stepCount: m.conversation.stepCount,
          createdAt: m.conversation.createdAt,
          updatedAt: m.conversation.updatedAt,
          totals: m.mainTotals,
        });
      }
    }

    const tm = targetSummary?.trajectoryMetadata || {};
    const snapshot = finalizeSnapshot(primary, subagentSummaries, {
      parentId: tm.parentConversationId || null,
      rootId: tm.rootConversationId || null,
      lang: preferences.lang,
      unitSystem: preferences.unitSystem,
    });

    return { ...snapshot, etag: nextEtag };
  }

  #collectLocalSubagentIds(local, selfId) {
    const ids = new Map();
    for (const member of local.swarmMembers || []) {
      if (member.conversationId && member.conversationId !== selfId && CONVERSATION_ID_RE.test(member.conversationId)) {
        ids.set(member.conversationId, { role: member.role || member.name, typeName: 'swarm' });
      }
    }
    for (const call of local.subagentCalls || []) {
      if (call.conversationId && call.conversationId !== selfId && CONVERSATION_ID_RE.test(call.conversationId)) {
        ids.set(call.conversationId, { role: call.role || call.typeName || 'subagent', typeName: call.typeName || 'subagent' });
      }
    }
    return [...ids.entries()].slice(0, MAX_SUBAGENT_FANOUT);
  }

  async #loadLocalSubagents(subEntries, preferences) {
    const results = [];
    for (const [subId, meta] of subEntries) {
      const subLocal = await readLocalConversation(this.#paths.appDataCandidates, subId).catch(() => null);
      if (!subLocal) continue;
      const m = computeMetricsFromTranscript(subId, subLocal, preferences);
      results.push({
        id: subId,
        parentId: null,
        role: meta.role,
        typeName: meta.typeName,
        status: m.conversation.status,
        isRunning: false,
        model: m.conversation.model,
        contextUsed: m.context.usedTokens,
        contextMax: m.context.maxTokens,
        contextPercent: m.context.usedPercent,
        totalTokens: m.mainTotals.totalTokens,
        uncachedInput: m.mainTotals.uncachedInput,
        cacheRead: m.mainTotals.cacheRead,
        output: m.mainTotals.output,
        cacheHitRate: m.cache.cumulativeHitRate,
        avgStreamingTps: m.throughput.avgStreamingTps,
        stepCount: m.conversation.stepCount,
        createdAt: m.conversation.createdAt,
        updatedAt: m.conversation.updatedAt,
        totals: m.mainTotals,
      });
    }
    return results;
  }
}

/**
 * 启动 Sidecar Web Server 并挂载所有接口。
 *
 * @return {Promise<object>}
 */
async function startSidecar() {
  const { SidecarApp, Response } = await loadSidecarSdk();
  const app = new SidecarApp();
  const paths = resolvePlatformPaths();
  const prefs = new PreferencesStore(paths.dataDir);
  const quotaHistory = new QuotaHistoryStore(paths.dataDir);
  const usageLedger = new UsageLedgerStore({
    dataDir: paths.dataDir,
    appDataCandidates: paths.appDataCandidates || [],
  });
  const lsClient = new LanguageServerClient({ productName: paths.productName });
  const initPrefs = await prefs.load().catch(() => null);
  const watchdog = new AvailabilityWatchdog({
    lsClient,
    config: initPrefs?.watchdog,
    lang: initPrefs?.lang || 'zh-CN',
  });
  const service = new PanelService({ lsClient, prefs, paths, quotaHistory, usageLedger, watchdog });
  const cdpBridge = new CdpBridge({
    panelService: service,
    productName: paths.productName,
    getHostThemeFn: () => service.getHostTheme(),
  });
  service.setCdpBridge(cdpBridge);

  const indexHtml = readFileSync(join(__dirname, 'index.html'), 'utf8');
  app.page(
    '/',
    () =>
      new Response(indexHtml, {
        contentType: 'text/html; charset=utf-8',
        headers: { 'X-Content-Type-Options': 'nosniff' },
      }),
  );

  for (const [route, info] of Object.entries(STATIC_ASSETS)) {
    const content = readFileSync(join(__dirname, info.file), 'utf8');
    app.api(
      route,
      () =>
        new Response(content, {
          contentType: info.contentType,
          headers: { 'X-Content-Type-Options': 'nosniff' },
        }),
      'GET',
    );
  }

  app.api(
    '/api/snapshot',
    (data) => {
      const conv = data.conversationId || app.config.conversationId || null;
      return service.getSnapshot({
        conversationId: conv,
        etag: data.etag || null,
        force: data.force === '1' || data.force === true,
      });
    },
    'GET',
  );

  app.api(
    '/api/conversations',
    (data) => {
      const conv = data.conversationId || app.config.conversationId || null;
      return service.getConversations(conv);
    },
    'GET',
  );

  app.api('/api/preferences', () => service.getPreferences(), 'GET');
  app.api('/api/preferences', (data) => service.updatePreferences(data), 'POST');
  app.api('/api/cdp/status', () => service.getCdpStatus(), 'GET');
  app.api(
    '/api/ui-intent',
    (data) =>
      service.waitForUiIntent({
        afterId: Number(data.afterId) || 0,
        waitMs: Number(data.waitMs) || 0,
      }),
    'GET',
  );
  app.api(
    '/api/composer/insert-compact',
    (data) =>
      service.insertCompactInHost({
        conversationId: data.conversationId || app.config.conversationId || null,
      }),
    'POST',
  );
  app.api('/api/watchdog/status', () => service.getWatchdogStatus(), 'GET');
  app.api(
    '/api/watchdog/test',
    (data) =>
      service.testWatchdogChannel({
        channelId: data.channelId || null,
        channel: data.channel || null,
      }),
    'POST',
  );
  app.api(
    '/api/quota',
    (data) =>
      service.getQuota({
        model: data.model || null,
        modelKey: data.modelKey || null,
        force: data.force === '1' || data.force === true,
      }),
    'GET',
  );
  app.api(
    '/api/stats',
    (data) =>
      service.getUsageStats({
        period: data.period || 'day',
        targetKey: data.targetKey || null,
        force: data.force === '1' || data.force === true,
      }),
    'GET',
  );

  // 启动 3 秒后后台静默预热全量用量账本，避开首屏竞争并实现统计 Tab 秒开
  const warmupTimer = setTimeout(() => {
    void usageLedger.sync({ force: false }).catch((err) => {
      console.warn('[token-lens] Usage ledger warmup skipped:', err?.message || err);
    });
  }, 3000);
  if (typeof warmupTimer.unref === 'function') warmupTimer.unref();

  watchdog.start();
  cdpBridge.start();
  return app.run();
}

const isEntrypoint =
  process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].toLowerCase();

if (isEntrypoint) {
  startSidecar().catch((err) => {
    console.error('[token-lens] Sidecar failed to start:', err.message);
    process.exitCode = 1;
  });
}
