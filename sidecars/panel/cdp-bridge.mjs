/**
 * CDP 桥接编排器，负责主窗口目标追踪、只读脚本注入、防风控缓存复用与偏好变更即时推送。
 *
 * @author Ateng
 * @since 2026-11-30
 */

import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpClient, discoverCdpTargets } from './cdp-client.mjs';
import { resolvePreChatContextEstimate } from './metrics.mjs';
import { DEFAULT_INLINE_STATUS_PREFERENCES } from './store.mjs';
import { CONVERSATION_ID_RE } from './transcript.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { fmtCompact, fmtCompactTitle } = require('./units.cjs');

const DEFAULT_RECONCILE_MS = 5000;
const BINDING_NAME = '__tokenLensCall';
const VALID_STATS_PERIODS = new Set(['day', 'week', 'month', 'year', 'all']);
const VALID_SETTINGS_TABS = new Set(['context', 'watchdog', 'inline']);
const TARGET_KEY_RE = /^[0-9A-Za-z-]{1,32}$/;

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
      showEmptyOverview: inline.showEmptyOverview !== false,
      showTurnReceipt: inline.showTurnReceipt !== false,
      showRate: inline.showRate !== false,
      showUsage: inline.showUsage !== false,
      showContext: inline.showContext !== false,
      showQuota: inline.showQuota !== false,
      showQuotaResetBar: inline.showQuotaResetBar !== false,
      cdpPort: Number.isInteger(inline.cdpPort) ? inline.cdpPort : null,
    },
  };
}

function summarizeGroupModels(models = []) {
  const names = [];
  const seen = new Set();
  for (const m of Array.isArray(models) ? models : []) {
    const raw = String(m?.display || m?.modelId || '').trim();
    if (!raw) continue;
    const base = raw.replace(/\s*\([^)]*\)\s*$/g, '').trim();
    if (!base || seen.has(base)) continue;
    seen.add(base);
    names.push(base);
    if (names.length >= 4) break;
  }
  return names.join(' / ');
}

function sanitizeBucketItem(b) {
  return {
    bucketId: b.bucketId || '',
    displayName: b.displayName || b.window || '',
    window: String(b?.window || '').toLowerCase(),
    remainingPct: typeof b?.remainingPct === 'number' && Number.isFinite(b.remainingPct) ? b.remainingPct : null,
    usedPct: typeof b?.usedPct === 'number' && Number.isFinite(b.usedPct) ? b.usedPct : null,
    alertLevel: b?.alertLevel || 'normal',
    isIdleFull: Boolean(b?.isIdleFull),
    resetTime: b?.resetTime || null,
    resetsInSec: typeof b?.resetsInSec === 'number' && Number.isFinite(b.resetsInSec) ? b.resetsInSec : null,
    timeElapsedPct: typeof b?.timeElapsedPct === 'number' && Number.isFinite(b.timeElapsedPct) ? b.timeElapsedPct : null,
    pacingStatus: b?.pacingStatus || null,
    burnStatus: b?.burnStatus || null,
    burnRatePctPerHour: typeof b?.burnRatePctPerHour === 'number' && Number.isFinite(b.burnRatePctPerHour) ? b.burnRatePctPerHour : null,
    etaDepletionSec: typeof b?.etaDepletionSec === 'number' && Number.isFinite(b.etaDepletionSec) ? b.etaDepletionSec : null,
    willDepleteBeforeReset: Boolean(b?.willDepleteBeforeReset),
  };
}

function pickPrimaryBuckets(rawBuckets = []) {
  const fiveHour = rawBuckets.find((b) => String(b?.window || '').toLowerCase() === '5h');
  const weekly = rawBuckets.find((b) => String(b?.window || '').toLowerCase() === 'weekly');
  const picked = [];
  if (fiveHour) picked.push(fiveHour);
  if (weekly) picked.push(weekly);
  if (picked.length === 0) {
    picked.push(...rawBuckets.slice(0, 2));
  }
  return picked.map(sanitizeBucketItem);
}

function buildCompactCredits(quota, unitOpts) {
  const c = quota?.credits;
  if (!c || typeof c !== 'object') return null;
  const fmtIntText = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n).toLocaleString('en-US') : null);
  return {
    planName: c.planName || null,
    promptAvailable: typeof c.promptAvailable === 'number' ? c.promptAvailable : null,
    promptAvailableText: fmtIntText(c.promptAvailable),
    promptMonthly: typeof c.promptMonthly === 'number' ? c.promptMonthly : null,
    promptMonthlyText: typeof c.promptMonthly === 'number' ? fmtCompact(c.promptMonthly, unitOpts) : null,
    flowAvailable: typeof c.flowAvailable === 'number' ? c.flowAvailable : null,
    flowAvailableText: fmtIntText(c.flowAvailable),
    flowMonthly: typeof c.flowMonthly === 'number' ? c.flowMonthly : null,
    flowMonthlyText: typeof c.flowMonthly === 'number' ? fmtCompact(c.flowMonthly, unitOpts) : null,
  };
}

function buildCompactQuotaSummary(quota, unitOpts) {
  if (!quota?.available || !Array.isArray(quota.groups) || quota.groups.length === 0) {
    return {
      available: false,
      activeGroupName: null,
      activeMatchKind: 'none',
      alertLevel: 'normal',
      updatedAt: null,
      tierName: null,
      credits: null,
      buckets: [],
      groups: [],
    };
  }

  const activeGroup =
    (Number.isInteger(quota.activeGroupIndex) && quota.groups[quota.activeGroupIndex]) ||
    quota.groups.find((g) => g.isActive) ||
    quota.groups[0];

  const groups = quota.groups.map((g, idx) => ({
    displayName: g.displayName || 'Quota',
    isActive: g === activeGroup || idx === quota.activeGroupIndex,
    alertLevel: g.alertLevel || 'normal',
    modelsSummary: summarizeGroupModels(g.models),
    buckets: pickPrimaryBuckets(Array.isArray(g.buckets) ? g.buckets : []),
  }));

  return {
    available: true,
    activeGroupName: activeGroup?.displayName || 'Quota',
    activeMatchKind: quota.activeMatchKind || 'fallback',
    alertLevel: activeGroup?.alertLevel || 'normal',
    updatedAt: quota.updatedAt || null,
    tierName: quota.tier?.name || quota.credits?.planName || null,
    credits: buildCompactCredits(quota, unitOpts),
    buckets: pickPrimaryBuckets(Array.isArray(activeGroup?.buckets) ? activeGroup.buckets : []),
    groups,
  };
}

function formatSeriesBarLabel(key, period) {
  if (!key) return '';
  if (period === 'day' || period === 'week') return key.slice(5);
  if (period === 'month') return key.slice(2);
  return key;
}

function buildOverviewUsageSummary(usageStats, unitOpts) {
  if (!usageStats || typeof usageStats !== 'object') return null;
  const sel = usageStats.selected || {};
  const total = Number(sel.totalTokens) || 0;
  const uncached = Number(sel.uncachedInput) || 0;
  const cacheRead = Number(sel.cacheRead) || 0;
  const output = Number(sel.output) || 0;
  const period = usageStats.period || 'day';
  const seriesPeriod = usageStats.seriesPeriod || period;
  const series = (Array.isArray(usageStats.series) ? usageStats.series : []).map((s) => ({
    key: s.key,
    label: formatSeriesBarLabel(s.key, seriesPeriod),
    totalTokens: Number(s.totalTokens) || 0,
    totalText: fmtCompact(Number(s.totalTokens) || 0, unitOpts),
    turns: Number(s.turns) || 0,
  }));

  return {
    period,
    seriesPeriod,
    selectedKey: usageStats.selectedKey || null,
    isDrilledDown: Boolean(
      usageStats.selectedKey &&
        ((period === 'all' && usageStats.selectedKey !== 'all') ||
          (period !== 'all' && series.length > 0 && usageStats.selectedKey !== series.at(-1)?.key)),
    ),
    selected: {
      totalTokens: total,
      totalText: fmtCompact(total, unitOpts),
      totalTitle: fmtCompactTitle(total, unitOpts),
      uncachedInput: uncached,
      uncachedText: fmtCompact(uncached, unitOpts),
      cacheRead,
      cacheReadText: fmtCompact(cacheRead, unitOpts),
      output,
      outputText: fmtCompact(output, unitOpts),
      turns: Number(sel.turns) || 0,
      cacheHitRate: typeof sel.cacheHitRate === 'number' && Number.isFinite(sel.cacheHitRate) ? sel.cacheHitRate : null,
    },
    series,
    byModel: (Array.isArray(usageStats.byModel) ? usageStats.byModel : []).slice(0, 5).map((m) => ({
      model: m.model || m.modelKey || 'Unknown',
      totalTokens: Number(m.totalTokens) || 0,
      totalText: fmtCompact(Number(m.totalTokens) || 0, unitOpts),
      totalTitle: fmtCompactTitle(Number(m.totalTokens) || 0, unitOpts),
      sharePct: typeof m.sharePct === 'number' && Number.isFinite(m.sharePct) ? m.sharePct : 0,
      cacheHitRate: typeof m.cacheHitRate === 'number' && Number.isFinite(m.cacheHitRate) ? m.cacheHitRate : null,
    })),
  };
}

function buildSanitizedWatchdogSummary(watchdogStatus) {
  if (!watchdogStatus || typeof watchdogStatus !== 'object') return null;
  const incidents = Array.isArray(watchdogStatus.activeIncidents)
    ? watchdogStatus.activeIncidents.slice(0, 4).map((inc) => ({
        kind: inc.kind || 'incident',
        severity: inc.severity || 'warn',
        title: String(inc.title || '').slice(0, 80),
        summary: String(inc.summary || '').slice(0, 120),
      }))
    : [];
  return {
    enabled: watchdogStatus.enabled !== false,
    running: Boolean(watchdogStatus.running),
    initialized: Boolean(watchdogStatus.initialized),
    lsHealthy: watchdogStatus.lsHealthy !== false,
    activeIncidents: incidents,
  };
}

const MAX_INLINE_RECEIPTS = 80;
const INTL_UNIT_OPTS = { unitSystem: 'intl' };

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

function formatClockRangeText(startedAtMs, endedAtMs, isEstimatedTiming, nowMs = Date.now()) {
  if (typeof startedAtMs !== 'number' || !Number.isFinite(startedAtMs)) return '';
  const startDt = new Date(startedAtMs);
  const nowDt = new Date(nowMs);
  const hasEnd = typeof endedAtMs === 'number' && Number.isFinite(endedAtMs);
  const endDt = hasEnd ? new Date(endedAtMs) : startDt;

  const fmtTime = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  const fmtDay = (d) => `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

  const crossDay = !sameLocalDay(startDt, endDt);
  const notToday = !sameLocalDay(startDt, nowDt) || !sameLocalDay(endDt, nowDt);
  const startStr = notToday || crossDay ? `${fmtDay(startDt)} ${fmtTime(startDt)}` : fmtTime(startDt);
  const endStr = crossDay ? `${fmtDay(endDt)} ${fmtTime(endDt)}` : fmtTime(endDt);
  const prefix = isEstimatedTiming ? '~' : '';
  return hasEnd ? `${startStr}–${prefix}${endStr}` : startStr;
}

function formatDurationCompact(sec) {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return null;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const totalSec = Math.round(sec);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${s}s`;
}

function buildMarkdownTurnReceipt(item, lang) {
  const isEn = lang === 'en';
  const lines = [
    `[Token Lens] #${item.roundIndex} · ${item.model || 'Unknown'}`,
    `- ${isEn ? 'Time' : '时间'}: ${item.timeRangeText || '—'}${item.elapsedText ? ` (${item.elapsedText})` : ''}`,
    `- ${isEn ? 'Speed' : '速率'}: ${item.rateText || '—'} · TTFT ${item.ttftFirstText || '—'} · ${isEn ? 'Stream' : '流式'} ${item.streamingSecText || '—'} · ${isEn ? 'Tools' : '工具'} ${item.toolSecText || '0.0s'}`,
    `- ${isEn ? 'Tokens' : '消耗'}: ↑${item.uncachedText} · ${isEn ? 'Cache Read' : '缓存读取'} ${item.cacheReadText} (${item.cacheHitText}) · ↓${item.outputText} (${isEn ? 'Think' : '思考'} ${item.thinkingText} / ${isEn ? 'Resp' : '正文'} ${item.responseText})`,
  ];
  if (item.contextUsedText) {
    const ctxMax = item.contextMaxText ? ` / ${item.contextMaxText}` : '';
    const ctxPct = item.contextPctText ? ` (${item.contextPctText}${item.contextDeltaText ? ` · ${item.contextDeltaText}` : ''})` : '';
    lines.push(`- ${isEn ? 'Context' : '上下文'}: ${item.contextUsedText}${ctxMax}${ctxPct}`);
  }
  if (item.retryCount > 0) {
    lines.push(`- ${isEn ? 'Retries' : '重试'}: ${item.retryCount} (+${item.retryText})`);
  }
  if (item.subagents?.count > 0) {
    lines.push(`- ${isEn ? 'Subagents' : '子代理'}: ${item.subagents.count} (${item.subagents.totalText})`);
  }
  return lines.join('\n');
}

function buildResponseTurnReceiptPayload(rt, lang) {
  const tok = rt.tokens || {};
  const ctx = rt.context || {};
  const tm = rt.timing || {};
  const sub = rt.subagents || { count: 0, totalTokens: 0, items: [] };

  const fmtTok = (n) => (typeof n === 'number' && Number.isFinite(n) ? fmtCompact(n, INTL_UNIT_OPTS) : null);
  const fmtTokTitle = (n) =>
    typeof n === 'number' && Number.isFinite(n)
      ? fmtCompactTitle(n, { unitSystem: 'intl', includeContrast: false })
      : '';

  const uncachedInput = Number(tok.uncachedInput) || 0;
  const cacheRead = Number(tok.cacheRead) || 0;
  const cacheWrite = Number(tok.cacheWrite) || 0;
  const output = Number(tok.output) || 0;
  const thinking = Number(tok.thinking) || 0;
  const response = Number(tok.response) || 0;
  const totalTokens = Number(tok.total) || uncachedInput + cacheRead + cacheWrite + output;

  const ctxUsed = typeof ctx.usedTokens === 'number' && Number.isFinite(ctx.usedTokens) ? ctx.usedTokens : null;
  const ctxMax = typeof ctx.maxTokens === 'number' && Number.isFinite(ctx.maxTokens) ? ctx.maxTokens : null;
  const ctxPct = typeof ctx.usedPercent === 'number' && Number.isFinite(ctx.usedPercent) ? ctx.usedPercent : null;
  const ctxDelta = typeof ctx.deltaTokens === 'number' && Number.isFinite(ctx.deltaTokens) ? ctx.deltaTokens : null;
  let contextDeltaText = null;
  if (ctxDelta !== null && ctxDelta !== 0) {
    contextDeltaText = `${ctxDelta > 0 ? '+' : '-'}${fmtCompact(Math.abs(ctxDelta), INTL_UNIT_OPTS)}`;
  }

  const rateVal = typeof rt.streamingTps === 'number' && Number.isFinite(rt.streamingTps) ? rt.streamingTps : null;
  const elapsedText = formatDurationCompact(rt.wallSec);
  const timeRangeText = formatClockRangeText(rt.startedAtMs, rt.endedAtMs, rt.isEstimatedTiming);

  const item = {
    roundIndex: rt.roundIndex,
    status: rt.status || 'completed',
    settled: rt.settled !== false,
    source: rt.source || 'rpc',
    model: rt.model || 'Unknown',
    models: Array.isArray(rt.models) ? rt.models : [],
    startedAt: rt.startedAt || null,
    endedAt: rt.endedAt || null,
    startedAtMs: typeof rt.startedAtMs === 'number' ? rt.startedAtMs : null,
    endedAtMs: typeof rt.endedAtMs === 'number' ? rt.endedAtMs : null,
    wallSec: typeof rt.wallSec === 'number' && Number.isFinite(rt.wallSec) ? rt.wallSec : null,
    elapsedText: elapsedText ? `${rt.isEstimatedTiming ? '~' : ''}${elapsedText}` : null,
    timeRangeText,
    isEstimatedTiming: Boolean(rt.isEstimatedTiming),
    isEstimatedSpeed: Boolean(rt.isEstimatedSpeed),
    streamingTps: rateVal,
    rateText: rateVal !== null ? `${rt.isEstimatedSpeed ? '~' : ''}${rateVal.toFixed(1)} tok/s` : null,
    ttftFirstSec: typeof tm.ttftFirstSec === 'number' ? tm.ttftFirstSec : null,
    ttftFirstText: typeof tm.ttftFirstSec === 'number' ? `${tm.ttftFirstSec.toFixed(2)}s` : null,
    ttftTotalSec: typeof tm.ttftTotalSec === 'number' ? tm.ttftTotalSec : null,
    ttftTotalText: typeof tm.ttftTotalSec === 'number' ? `${tm.ttftTotalSec.toFixed(2)}s` : null,
    streamingSec: typeof tm.streamingSec === 'number' ? tm.streamingSec : null,
    streamingSecText: formatDurationCompact(tm.streamingSec),
    toolSec: typeof tm.toolSec === 'number' ? tm.toolSec : 0,
    toolSecText: formatDurationCompact(tm.toolSec || 0),
    uncachedInput,
    uncachedText: fmtTok(uncachedInput) || '0',
    uncachedTitle: fmtTokTitle(uncachedInput),
    cacheRead,
    cacheReadText: fmtTok(cacheRead) || '0',
    cacheReadTitle: fmtTokTitle(cacheRead),
    cacheWrite,
    cacheWriteText: fmtTok(cacheWrite) || '0',
    output,
    outputText: fmtTok(output) || '0',
    outputTitle: fmtTokTitle(output),
    thinking,
    thinkingText: fmtTok(thinking) || '0',
    response,
    responseText: fmtTok(response) || '0',
    totalTokens,
    totalText: fmtTok(totalTokens) || '0',
    totalTitle: fmtTokTitle(totalTokens),
    cacheHitRate: typeof rt.cacheHitRate === 'number' && Number.isFinite(rt.cacheHitRate) ? rt.cacheHitRate : null,
    cacheHitText:
      typeof rt.cacheHitRate === 'number' && Number.isFinite(rt.cacheHitRate)
        ? `${Math.round(rt.cacheHitRate * 100)}%`
        : '—',
    cacheHitExactText:
      typeof rt.cacheHitRate === 'number' && Number.isFinite(rt.cacheHitRate)
        ? `${(rt.cacheHitRate * 100).toFixed(1)}%`
        : '—',
    cacheRebuilt: Boolean(rt.cacheRebuilt),
    retryCount: Number(rt.retryCount) || 0,
    retryTokens: Number(rt.retryTokens) || 0,
    retryText: fmtTok(Number(rt.retryTokens) || 0) || '0',
    contextUsedTokens: ctxUsed,
    contextMaxTokens: ctxMax,
    contextUsedText: fmtTok(ctxUsed),
    contextUsedTitle: fmtTokTitle(ctxUsed),
    contextMaxText: fmtTok(ctxMax),
    contextMaxTitle: fmtTokTitle(ctxMax),
    contextUsedPercent: ctxPct,
    contextPctText: ctxPct !== null ? `${Math.round(ctxPct)}%` : null,
    contextExactPctText: ctxPct !== null ? `${ctxPct.toFixed(1)}%` : null,
    contextDeltaTokens: ctxDelta,
    contextDeltaText,
    alertLevel: ctx.alertLevel || 'normal',
    llmCallCount: Number(rt.llmCallCount) || 1,
    tools: Array.isArray(rt.tools) ? rt.tools.slice(0, 8) : [],
    subagents: {
      count: Number(sub.count) || 0,
      totalTokens: Number(sub.totalTokens) || 0,
      totalText: fmtTok(Number(sub.totalTokens) || 0) || '0',
      totalTitle: fmtTokTitle(Number(sub.totalTokens) || 0),
      items: (Array.isArray(sub.items) ? sub.items : []).slice(0, 6).map((s) => ({
        role: String(s.role || 'Subagent').slice(0, 40),
        model: s.model ? String(s.model).slice(0, 48) : null,
        totalTokens: Number(s.totalTokens) || 0,
        totalText: fmtTok(Number(s.totalTokens) || 0) || '0',
        totalTitle: fmtTokTitle(Number(s.totalTokens) || 0),
      })),
    },
  };

  item.markdownReceipt = buildMarkdownTurnReceipt(item, lang);
  return item;
}

/**
 * 组装供输入框内嵌状态栏与新对话概览看板消费的轻量脱敏视图模型（遵循 ADR-0007 单位分流）。
 *
 * @param {object} [params] 原始输入参数
 * @param {string|null} [params.cascadeId=null] 当前窗口活跃会话 ID
 * @param {string|null} [params.composerModel=null] 输入框模型选择器显示名
 * @param {object|null} [params.snapshot=null] PanelService 会话快照
 * @param {object|null} [params.quota=null] PanelService 账号配额快照
 * @param {object|null} [params.usageStats=null] PanelService 当日周期用量汇总
 * @param {object|null} [params.overviewUsageStats=null] 新对话看板所选周期用量汇总
 * @param {object|null} [params.watchdogStatus=null] PanelService 巡检状态摘要
 * @param {object|null} [params.conversations=null] PanelService 会话列表摘要
 * @param {Array<object>|null} [params.modelCatalog=null] 在线模型目录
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
  overviewUsageStats = null,
  watchdogStatus = null,
  conversations = null,
  modelCatalog = null,
  accountProfile = null,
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

  let overview = null;
  if (!hasConversation && safePrefs.inlineStatus.showEmptyOverview) {
    const runningList = Array.isArray(conversations?.activeRunningOthers) ? conversations.activeRunningOthers : [];
    const acctSrc = accountProfile || quota?.account || null;
    const tierFallback = quota?.tier?.name || quota?.credits?.planName || null;
    const account =
      acctSrc || tierFallback
        ? {
            name: typeof acctSrc?.name === 'string' && acctSrc.name.trim() ? acctSrc.name.trim().slice(0, 64) : null,
            emailMasked:
              typeof acctSrc?.emailMasked === 'string' && acctSrc.emailMasked.trim()
                ? acctSrc.emailMasked.trim().slice(0, 80)
                : null,
            tierName: acctSrc?.tierName || tierFallback,
            planName: acctSrc?.planName || quota?.credits?.planName || null,
          }
        : null;
    overview = {
      account,
      preChatContext: resolvePreChatContextEstimate(composerModel, preferences, modelCatalog),
      usage: buildOverviewUsageSummary(overviewUsageStats || usageStats, unitOpts),
      watchdog: buildSanitizedWatchdogSummary(watchdogStatus),
      runningOthers: {
        count: runningList.length,
        titles: runningList.slice(0, 3).map((item) => String(item?.title || '').slice(0, 48)).filter(Boolean),
      },
    };
  }

  const responseTurns =
    hasConversation && safePrefs.inlineStatus.showTurnReceipt && Array.isArray(snapshot?.responseTurns)
      ? snapshot.responseTurns
          .slice(-MAX_INLINE_RECEIPTS)
          .map((rt) => buildResponseTurnReceiptPayload(rt, safePrefs.lang))
      : [];

  return {
    ok: true,
    hasConversation,
    cascadeId: hasConversation ? metrics.conversationId : null,
    composerModel: composerModel || null,
    hostTheme: { mode: hostTheme?.mode || snapshot?.hostTheme?.mode || 'system' },
    preferences: safePrefs,
    metrics,
    responseTurns,
    usage: {
      dailyTotalTokens,
      dailyText: dailyTotalTokens !== null ? fmtCompact(dailyTotalTokens, unitOpts) : null,
      dailyTitle: dailyTotalTokens !== null ? fmtCompactTitle(dailyTotalTokens, unitOpts) : '',
    },
    quota: buildCompactQuotaSummary(quota, unitOpts),
    overview,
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
    inlineOverviewPath = join(__dirname, 'inline-overview.js'),
    inlineTurnReceiptPath = join(__dirname, 'inline-turn-receipt.js'),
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
    if (typeof inlineScriptSource === 'string') {
      this.#scriptSource = inlineScriptSource;
    } else {
      const chunks = [];
      if (inlineOverviewPath && existsSync(inlineOverviewPath)) {
        chunks.push(readFileSync(inlineOverviewPath, 'utf8'));
      }
      if (inlineTurnReceiptPath && existsSync(inlineTurnReceiptPath)) {
        chunks.push(readFileSync(inlineTurnReceiptPath, 'utf8'));
      }
      chunks.push(readFileSync(inlineScriptPath, 'utf8'));
      this.#scriptSource = chunks.join('\n;\n');
    }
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

  /**
   * 仅向匹配的 Antigravity 主窗口聊天输入框安全填入固定指令 `/compact`（不触发表单提交、不覆盖已有草稿）。
   *
   * @param {{ conversationId?: string|null }} [params] 目标会话线索
   * @return {Promise<{ ok: boolean, mode?: string, reason?: string }>}
   */
  async insertCompact({ conversationId = null } = {}) {
    const activeSessions = [...this.#sessions.entries()].filter(([, client]) => client && !client.isClosed);
    if (activeSessions.length === 0) {
      return { ok: false, reason: 'cdp_unavailable' };
    }

    const probeExpr = 'typeof window.__tokenLensProbeTarget === "function" ? window.__tokenLensProbeTarget() : null';
    const probes = await Promise.all(
      activeSessions.map(async ([id, client]) => {
        try {
          const res = await client.send('Runtime.evaluate', { expression: probeExpr, returnByValue: true }, 1500);
          const val = res?.result?.value;
          return { id, client, info: val && typeof val === 'object' ? val : null };
        } catch {
          return { id, client, info: null };
        }
      }),
    );

    const eligible = probes.filter((p) => p.info?.hasComposer);
    if (eligible.length === 0) {
      return { ok: false, reason: 'composer_not_found' };
    }

    let selected = null;
    if (conversationId) {
      const matched = eligible.filter((p) => p.info.cascadeId === conversationId);
      if (matched.length === 1) selected = matched[0];
    }
    if (!selected && eligible.length === 1) {
      selected = eligible[0];
    }
    if (!selected) {
      const focused = eligible.filter((p) => p.info.focused);
      if (focused.length === 1) selected = focused[0];
    }
    if (!selected) {
      return { ok: false, reason: 'ambiguous_target' };
    }

    try {
      const insertExpr =
        'typeof window.__tokenLensInsertCompact === "function" ? window.__tokenLensInsertCompact() : { ok: false, reason: "helper_unavailable" }';
      const res = await selected.client.send(
        'Runtime.evaluate',
        { expression: insertExpr, returnByValue: true },
        2000,
      );
      const val = res?.result?.value;
      if (val && typeof val === 'object') return val;
      return { ok: false, reason: 'invalid_response' };
    } catch (err) {
      this.#recordError('CDP insertCompact failed', err);
      return { ok: false, reason: 'cdp_eval_failed' };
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
      // 严禁在页面绑定中暴露写配置或告警通道接口，仅允许只读查询与一次性设置页签跳转意图
      if (parsed?.action === 'getInlineState') {
        responsePayload = await this.#resolveInlineState(parsed);
      } else if (parsed?.action === 'openPanelSettings') {
        const tab = VALID_SETTINGS_TABS.has(parsed?.tab) ? parsed.tab : 'inline';
        const intent =
          typeof this.#panelService.requestUiIntent === 'function'
            ? this.#panelService.requestUiIntent({ type: 'openSettings', tab })
            : null;
        responsePayload = { ok: true, intent };
      } else {
        responsePayload = { ok: false, error: 'forbidden_action' };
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
    const statsPeriod = VALID_STATS_PERIODS.has(req?.statsPeriod) ? req.statsPeriod : 'day';
    const rawTarget = typeof req?.statsTargetKey === 'string' ? req.statsTargetKey.trim() : '';
    const statsTargetKey = rawTarget && TARGET_KEY_RE.test(rawTarget) ? rawTarget : null;

    const preferences = await this.#panelService.getPreferences();
    let snapshot = null;
    if (cascadeId) {
      snapshot = await this.#panelService.getSnapshot({ conversationId: cascadeId, force: false });
    }

    const hasConversation = Boolean(cascadeId && snapshot && !snapshot.empty && !snapshot.notFound);
    const needOverview = !hasConversation && preferences?.inlineStatus?.showEmptyOverview !== false;
    const needCustomOverviewUsage = needOverview && (statsPeriod !== 'day' || Boolean(statsTargetKey));

    const snapModel = snapshot?.conversation?.model || null;
    const snapModelKey = snapshot?.conversation?.modelKey || null;
    const quotaModel = composerModel || snapModel;
    const quotaModelKey = composerModel && snapModel && composerModel !== snapModel ? null : snapModelKey;

    const [quota, usageStats, overviewUsageStats, conversations, modelCatalog, hostTheme] = await Promise.all([
      // 严格复用 ls-client 与 usage-ledger 既有缓存，绝不从高频页面轮询绕过 TTL 强刷
      this.#panelService.getQuota({ model: quotaModel, modelKey: quotaModelKey, force: false }),
      typeof this.#panelService.getUsageStats === 'function'
        ? this.#panelService.getUsageStats({ period: 'day', force: false }).catch(() => null)
        : Promise.resolve(null),
      needCustomOverviewUsage && typeof this.#panelService.getUsageStats === 'function'
        ? this.#panelService.getUsageStats({ period: statsPeriod, targetKey: statsTargetKey, force: false }).catch(() => null)
        : Promise.resolve(null),
      needOverview && typeof this.#panelService.getConversations === 'function'
        ? this.#panelService.getConversations(null).catch(() => null)
        : Promise.resolve(null),
      needOverview && typeof this.#panelService.getModelCatalog === 'function'
        ? this.#panelService.getModelCatalog().catch(() => [])
        : Promise.resolve([]),
      snapshot?.hostTheme
        ? Promise.resolve(snapshot.hostTheme)
        : this.#getHostThemeFn
          ? Promise.resolve(this.#getHostThemeFn()).catch(() => ({ mode: 'system' }))
          : Promise.resolve({ mode: 'system' }),
    ]);

    const watchdogStatus =
      needOverview && typeof this.#panelService.getWatchdogStatus === 'function'
        ? this.#panelService.getWatchdogStatus()
        : null;

    const accountProfile =
      quota?.account ||
      (needOverview && typeof this.#panelService.getAccountProfile === 'function'
        ? await this.#panelService.getAccountProfile().catch(() => null)
        : null);

    return buildInlineStatePayload({
      cascadeId,
      composerModel,
      snapshot,
      quota,
      usageStats,
      overviewUsageStats,
      watchdogStatus,
      conversations,
      modelCatalog,
      accountProfile,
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
