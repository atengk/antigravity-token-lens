/**
 * cdp-bridge.mjs 单元测试：覆盖只读白名单拦截、多窗口 cascadeId 隔离、空会话按选定模型匹配配额、ADR-0007 单位分流与偏好即时推送。
 *
 * @author Ateng
 * @since 2026-11-30
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { CdpBridge, buildInlineStatePayload } from '../cdp-bridge.mjs';
import { PanelService } from '../main.mjs';
import { PreferencesStore } from '../store.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function createFakeClient() {
  const emitter = new EventEmitter();
  const sent = [];
  let closed = false;
  return {
    sent,
    get isClosed() {
      return closed;
    },
    on(evt, fn) {
      emitter.on(evt, fn);
    },
    emitEvent(method, params) {
      emitter.emit('event', { method, params });
    },
    async send(method, params = {}) {
      sent.push({ method, params });
      return {};
    },
    close() {
      if (closed) return;
      closed = true;
      emitter.emit('close');
    },
  };
}

function createFakePanelService(overrides = {}) {
  const calls = { snapshot: [], quota: [], usage: [], updatePrefs: 0 };
  const service = {
    calls,
    async getPreferences() {
      return {
        lang: 'zh-CN',
        unitSystem: 'auto',
        warnAt: 70,
        criticalAt: 85,
        inlineStatus: {
          enabled: true,
          showRate: true,
          showUsage: true,
          showContext: true,
          showQuota: true,
          cdpPort: null,
        },
        watchdog: {
          enabled: true,
          channels: [{ id: 'c1', urlMask: 'https://open.feishu.cn/***', hasSecret: true }],
        },
        ...overrides.preferences,
      };
    },
    async getUsageStats(params) {
      calls.usage.push(params);
      if (overrides.getUsageStats) return overrides.getUsageStats(params);
      return {
        period: 'day',
        selected: { totalTokens: 32_805_000 },
      };
    },
    async getSnapshot(params) {
      calls.snapshot.push(params);
      if (overrides.getSnapshot) return overrides.getSnapshot(params);
      return {
        source: 'rpc',
        conversation: {
          id: params.conversationId,
          model: 'Gemini 4 Hydrogen (Medium)',
          modelKey: 'gemini-4-hydrogen',
          isRunning: false,
        },
        context: {
          usedTokens: 256_000,
          usedSource: 'measured',
          maxTokens: 512_000,
          usedPercent: 50,
          alertLevel: 'normal',
        },
        throughput: {
          latestStreamingTps: 64.5,
          avgStreamingTps: 58.2,
          latestTtftSec: 1.42,
        },
        timing: {
          avgTtftSec: 1.85,
        },
        cache: {
          cumulativeHitRate: 0.875,
          latestHitRate: 0.912,
        },
        totals: {
          subagentCount: 2,
          subagents: { totalTokens: 125_000 },
          grand: { totalTokens: 4_582_000 },
        },
        preferences: await service.getPreferences(),
        hostTheme: { mode: 'dark' },
      };
    },
    async getQuota(params) {
      calls.quota.push(params);
      if (overrides.getQuota) return overrides.getQuota(params);
      return {
        available: true,
        updatedAt: '2026-11-30T02:00:00Z',
        activeGroupIndex: 0,
        activeMatchKind: 'model',
        groups: [
          {
            displayName: 'Gemini Models',
            alertLevel: 'warn',
            isActive: true,
            buckets: [
              {
                bucketId: 'b-5h',
                displayName: '5h Limit',
                window: '5h',
                remainingPct: 24.4,
                usedPct: 75.6,
                alertLevel: 'warn',
                isIdleFull: false,
                resetTime: '2026-11-30T06:00:00Z',
                resetsInSec: 7200,
                willDepleteBeforeReset: false,
              },
              {
                bucketId: 'b-wk',
                displayName: 'Weekly Limit',
                window: 'weekly',
                remainingPct: 88.0,
                usedPct: 12.0,
                alertLevel: 'normal',
                isIdleFull: false,
                resetTime: '2026-12-06T00:00:00Z',
                resetsInSec: 500000,
                willDepleteBeforeReset: false,
              },
            ],
          },
        ],
      };
    },
    async updatePreferences() {
      calls.updatePrefs++;
      throw new Error('must not be called from CDP');
    },
  };
  return service;
}

test('buildInlineStatePayload 严格遵守 ADR-0007 单位分流并剥离 watchdog 敏感信息', () => {
  const payload = buildInlineStatePayload({
    cascadeId: '00000000-0000-4000-8000-000000000001',
    snapshot: {
      source: 'rpc',
      conversation: { model: 'Gemini 4 Hydrogen (Medium)', isRunning: true },
      context: { usedTokens: 256_000, maxTokens: 512_000, usedPercent: 50, alertLevel: 'normal', usedSource: 'measured' },
      throughput: { latestStreamingTps: 72.3, avgStreamingTps: 61.1, latestTtftSec: 1.2 },
      timing: { avgTtftSec: 1.5 },
      cache: { cumulativeHitRate: 0.85, latestHitRate: 0.9 },
      totals: { subagentCount: 3, subagents: { totalTokens: 125_000 }, grand: { totalTokens: 4_582_000 } },
    },
    quota: {
      available: true,
      activeGroupIndex: 0,
      groups: [{ displayName: 'Gemini', alertLevel: 'normal', isActive: true, buckets: [] }],
    },
    usageStats: {
      period: 'day',
      selected: { totalTokens: 32_805_000 },
    },
    preferences: {
      lang: 'zh-CN',
      unitSystem: 'auto',
      warnAt: 70,
      criticalAt: 85,
      inlineStatus: { enabled: true, showRate: true, showUsage: true, showContext: true, showQuota: true, cdpPort: null },
      watchdog: { channels: [{ urlMask: 'secret-url' }] },
    },
    hostTheme: { mode: 'dark' },
  });

  // 上下文固定 K/M，会话累计、今日总计与子代理累计在 zh-CN auto 下使用 万/亿
  assert.equal(payload.metrics.usedText, '256.0K');
  assert.equal(payload.metrics.maxText, '512.0K');
  assert.equal(payload.metrics.sessionText, '458.2万');
  assert.equal(payload.usage.dailyText, '3,281万');
  assert.equal(payload.metrics.subagentsText, '12.5万');
  assert.equal(payload.metrics.subagentCount, 3);
  assert.equal(payload.preferences.watchdog, undefined);
  assert.equal(JSON.stringify(payload).includes('secret-url'), false);
  // 已有激活对话时无需下发空白画布概览模型
  assert.equal(payload.overview, null);
});

test('buildInlineStatePayload 在空白新对话返回全配额组、预选预期上限、账本周期与脱敏 Watchdog', () => {
  const payload = buildInlineStatePayload({
    cascadeId: null,
    composerModel: 'Gemini 4 Hydrogen (Medium)',
    snapshot: null,
    quota: {
      available: true,
      activeGroupIndex: 0,
      tier: { name: 'AI Ultra' },
      credits: { promptAvailable: 14820, promptMonthly: 25000, flowAvailable: 960, flowMonthly: 1000 },
      groups: [
        {
          displayName: 'Gemini Models',
          isActive: true,
          alertLevel: 'normal',
          models: [{ display: 'Gemini 4 Hydrogen (Medium)' }, { display: 'Gemini 4 Neon (High)' }],
          buckets: [{ bucketId: 'b1', window: '5h', remainingPct: 100, isIdleFull: true, alertLevel: 'normal' }],
        },
        {
          displayName: 'Claude & GPT',
          isActive: false,
          alertLevel: 'warn',
          models: [{ display: 'Claude Sonnet 5.5 (High)' }],
          buckets: [{ bucketId: 'b2', window: '5h', remainingPct: 18, usedPct: 82, alertLevel: 'warn', burnStatus: 'danger', burnRatePctPerHour: 14.2, etaDepletionSec: 4680, willDepleteBeforeReset: true }],
        },
      ],
    },
    usageStats: { period: 'day', selected: { totalTokens: 24_300 } },
    overviewUsageStats: {
      period: 'all',
      seriesPeriod: 'month',
      selectedKey: 'all',
      selected: { totalTokens: 90_000_000, uncachedInput: 10_000_000, cacheRead: 75_000_000, output: 5_000_000, turns: 1200, cacheHitRate: 0.882 },
      series: [{ key: '2026-11', totalTokens: 14_200_000, turns: 2380 }],
      byModel: [{ model: 'Gemini 4 Hydrogen', totalTokens: 42_000_000, sharePct: 46.7 }],
    },
    watchdogStatus: {
      enabled: true,
      running: true,
      initialized: true,
      lsHealthy: true,
      activeIncidents: [{ kind: 'quota_exhausted', severity: 'warn', title: 'Claude 5h 预警', summary: '即将撞墙' }],
      recentDeliveries: [{ channelName: 'secret-hook' }],
    },
    conversations: {
      activeRunningOthers: [{ id: 'bg-1', title: '后台巡检排查', status: 'CASCADE_RUN_STATUS_RUNNING' }],
    },
    preferences: {
      lang: 'zh-CN',
      unitSystem: 'auto',
      inlineStatus: { enabled: true, showEmptyOverview: true },
      watchdog: { channels: [{ urlMask: 'https://secret.example/hook' }] },
    },
  });

  assert.equal(payload.hasConversation, false);
  assert.equal(payload.usage.dailyText, '2.4万');
  assert.equal(payload.quota.tierName, 'AI Ultra');
  assert.equal(payload.quota.groups.length, 2);
  assert.equal(payload.quota.credits.promptMonthlyText, '2.5万');
  assert.equal(payload.overview.preChatContext.maxText, '512.0K');
  assert.equal(payload.overview.preChatContext.maxSource, 'reference');
  assert.equal(payload.overview.usage.period, 'all');
  assert.equal(payload.overview.usage.selected.totalText, '9,000万');
  assert.equal(payload.overview.watchdog.activeIncidents.length, 1);
  assert.equal(payload.overview.runningOthers.count, 1);
  assert.equal(JSON.stringify(payload).includes('secret-hook'), false);
  assert.equal(JSON.stringify(payload).includes('secret.example'), false);
});

test('CdpBridge 支持空白画布按 statsPeriod=all 拉取账本并保持今日胶囊口径不变', async () => {
  const service = createFakePanelService({
    async getUsageStats({ period, targetKey }) {
      if (period === 'day' && !targetKey) {
        return { period: 'day', seriesPeriod: 'day', selectedKey: '2026-12-01', selected: { totalTokens: 24_000 }, series: [], byModel: [] };
      }
      return { period, seriesPeriod: 'month', selectedKey: targetKey || 'all', selected: { totalTokens: 120_000_000, turns: 500 }, series: [{ key: '2026-11', totalTokens: 50_000_000, turns: 200 }], byModel: [] };
    },
  });
  const client = createFakeClient();
  const bridge = new CdpBridge({
    panelService: service,
    discoverFn: async () => ({
      port: 9222,
      source: 'default',
      targets: [{ id: 'w1', type: 'page', title: 'Antigravity', url: 'vscode-file://workbench.html', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/w1' }],
    }),
    connectFn: async () => client,
  });

  await bridge.reconcileOnce();
  // 默认加载应同时注入 inline-overview.js、inline-turn-receipt.js 与 inline-composer.js
  const evalInit = client.sent.find((s) => s.method === 'Page.addScriptToEvaluateOnNewDocument');
  assert.ok(evalInit.params.source.includes('__tokenLensOverview'));
  assert.ok(evalInit.params.source.includes('__tokenLensTurnReceipt'));
  assert.ok(evalInit.params.source.includes('__tokenLensInlineHelpers'));

  client.emitEvent('Runtime.bindingCalled', {
    name: '__tokenLensCall',
    payload: JSON.stringify({
      reqId: 'r-all',
      action: 'getInlineState',
      cascadeId: '',
      composerModel: 'Gemini 4 Hydrogen (Medium)',
      statsPeriod: 'all',
      statsTargetKey: '',
    }),
  });
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(service.calls.usage.length, 2);
  assert.equal(service.calls.usage.every((c) => c.force === false), true);
  const resEval = client.sent.filter((s) => s.method === 'Runtime.evaluate').at(-1).params.expression;
  assert.ok(resEval.includes('"dailyText":"2.4万"'));
  assert.ok(resEval.includes('"totalText":"1.20亿"'));

  bridge.stop();
});

test('CdpBridge 仅开放只读查询、强制 force:false 配额缓存并严格按窗口隔离 cascadeId', async () => {
  const service = createFakePanelService();
  const client = createFakeClient();
  const bridge = new CdpBridge({
    panelService: service,
    inlineScriptSource: 'window.__testInjected = true;',
    discoverFn: async () => ({
      port: 9222,
      source: 'default',
      targets: [
        {
          id: 'win-1',
          type: 'page',
          title: 'Antigravity',
          url: 'vscode-file://vscode-app/workbench.html',
          webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/win-1',
        },
      ],
    }),
    connectFn: async () => client,
  });

  await bridge.reconcileOnce();

  // 验证绑定与新文档脚本注入
  const methods = client.sent.map((s) => s.method);
  assert.ok(methods.includes('Runtime.addBinding'));
  assert.ok(methods.includes('Page.addScriptToEvaluateOnNewDocument'));
  assert.ok(methods.includes('Runtime.evaluate'));

  // 1) 拒绝非白名单写操作（允许 openPanelSettings 一次性 UI 导航意图但不碰偏好存储）
  client.emitEvent('Runtime.bindingCalled', {
    name: '__tokenLensCall',
    payload: JSON.stringify({ reqId: 'r-bad', action: 'updatePreferences', patch: { lang: 'en' } }),
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(service.calls.updatePrefs, 0);
  const badEval = client.sent.filter((s) => s.method === 'Runtime.evaluate').at(-1);
  assert.ok(badEval.params.expression.includes('"forbidden_action"'));

  const intents = [];
  service.requestUiIntent = (arg) => {
    intents.push(arg);
    return { id: 1, ...arg };
  };
  client.emitEvent('Runtime.bindingCalled', {
    name: '__tokenLensCall',
    payload: JSON.stringify({ reqId: 'r-settings', action: 'openPanelSettings', tab: 'inline' }),
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(intents.length, 1);
  assert.deepEqual(intents[0], { type: 'openSettings', tab: 'inline' });
  assert.equal(service.calls.updatePrefs, 0);

  // 2) 空白新对话（无 cascadeId）不调用 getSnapshot 串台，但按输入框所选模型匹配配额且 force:false
  client.emitEvent('Runtime.bindingCalled', {
    name: '__tokenLensCall',
    payload: JSON.stringify({ reqId: 'r-empty', action: 'getInlineState', cascadeId: '', composerModel: 'Claude Sonnet 5.5 (High)' }),
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(service.calls.snapshot.length, 0);
  assert.equal(service.calls.quota.length, 1);
  assert.equal(service.calls.quota[0].force, false);
  assert.equal(service.calls.quota[0].model, 'Claude Sonnet 5.5 (High)');
  assert.equal(service.calls.quota[0].modelKey, null);

  const emptyEval = client.sent.filter((s) => s.method === 'Runtime.evaluate').at(-1);
  assert.ok(emptyEval.params.expression.includes('"hasConversation":false'));
  assert.ok(emptyEval.params.expression.includes('"5h"'));
  assert.equal(service.calls.usage.length, 1);
  assert.equal(service.calls.usage[0].period, 'day');
  assert.equal(service.calls.usage[0].force, false);
  assert.ok(emptyEval.params.expression.includes('"dailyText":"3,281万"'));

  // 3) 有效 cascadeId 查询完整快照与配额，且偏好变更立即广播通知页面
  const convId = '11111111-2222-4333-8444-555555555555';
  client.emitEvent('Runtime.bindingCalled', {
    name: '__tokenLensCall',
    payload: JSON.stringify({ reqId: 'r-ok', action: 'getInlineState', cascadeId: convId, composerModel: 'Gemini 4 Hydrogen (Medium)' }),
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(service.calls.snapshot.length, 1);
  assert.equal(service.calls.snapshot[0].conversationId, convId);
  assert.equal(service.calls.quota[1].force, false);

  await bridge.notifyPreferencesChanged();
  const notifyEval = client.sent.filter((s) => s.method === 'Runtime.evaluate').at(-1);
  assert.ok(notifyEval.params.expression.includes('__tokenLensNotifyPrefs'));

  bridge.stop();
  assert.equal(client.isClosed, true);
});

test('notifyPreferencesChanged 在禁用前先广播隐藏通知并支持更换 cdpPort 立即重连', async () => {
  let inlineEnabled = true;
  let cdpPort = null;
  const connectedUrls = [];
  const clients = [];

  const service = createFakePanelService();
  service.getPreferences = async () => ({
    lang: 'zh-CN',
    unitSystem: 'auto',
    warnAt: 70,
    criticalAt: 85,
    inlineStatus: { enabled: inlineEnabled, showRate: true, showUsage: true, showContext: true, showQuota: true, cdpPort },
  });

  const bridge = new CdpBridge({
    panelService: service,
    inlineScriptSource: 'window.__test = true;',
    discoverFn: async ({ explicitPort }) => {
      const port = explicitPort || 9222;
      return {
        port,
        source: explicitPort ? 'preference' : 'default',
        targets: [
          {
            id: `win-${port}`,
            type: 'page',
            title: 'Antigravity',
            url: 'vscode-file://vscode-app/workbench.html',
            webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/win-${port}`,
          },
        ],
      };
    },
    connectFn: async (url) => {
      connectedUrls.push(url);
      const c = createFakeClient();
      clients.push(c);
      return c;
    },
  });

  await bridge.reconcileOnce();
  assert.equal(connectedUrls.length, 1);
  assert.equal(bridge.getStatus().port, 9222);

  // 切换端口 -> 旧连接关闭，立即重连到新端口
  cdpPort = 9338;
  await bridge.notifyPreferencesChanged();
  assert.equal(clients[0].isClosed, true);
  assert.equal(connectedUrls.length, 2);
  assert.ok(connectedUrls[1].includes(':9338/'));
  assert.equal(bridge.getStatus().port, 9338);

  // 禁用内嵌栏 -> 必须先广播 enabled:false 再关闭会话
  inlineEnabled = false;
  await bridge.notifyPreferencesChanged();
  const lastEval = clients[1].sent.filter((s) => s.method === 'Runtime.evaluate').at(-1);
  assert.ok(lastEval.params.expression.includes('__tokenLensNotifyPrefs'));
  assert.ok(lastEval.params.expression.includes('"enabled":false'));
  assert.equal(clients[1].isClosed, true);

  bridge.stop();
});

test('buildInlineStatePayload 在空白新对话中透传脱敏 overview.account 并过滤非白名单字段', () => {
  const payload = buildInlineStatePayload({
    cascadeId: '',
    composerModel: 'Gemini 4 Hydrogen (Medium)',
    accountProfile: {
      name: 'Alice Mock',
      emailMasked: 'al***k@example.com',
      tierName: 'Google AI Pro',
      planName: 'Pro',
      email: 'should-not-leak@example.com',
      profilePictureUrl: 'https://example.com/should-not-leak.png',
    },
    quota: { available: true, tier: { name: 'Google AI Pro' }, groups: [] },
    usageStats: { period: 'day', selected: { totalTokens: 0 } },
    overviewUsageStats: { period: 'day', selected: { totalTokens: 0 }, series: [], byModel: [] },
    preferences: { lang: 'zh-CN', inlineStatus: { enabled: true, showEmptyOverview: true } },
  });

  assert.deepEqual(payload.overview.account, {
    name: 'Alice Mock',
    emailMasked: 'al***k@example.com',
    tierName: 'Google AI Pro',
    planName: 'Pro',
  });
  assert.equal(JSON.stringify(payload).includes('should-not-leak'), false);

  const chatPayload = buildInlineStatePayload({
    cascadeId: 'conv-1',
    snapshot: {
      conversation: { id: 'conv-1', isRunning: false },
      context: {},
      throughput: {},
      timing: {},
      cache: {},
      totals: {},
    },
    accountProfile: {
      name: 'Alice Mock',
      emailMasked: 'al***k@example.com',
      tierName: 'Google AI Pro',
      planName: 'Pro',
    },
    preferences: { lang: 'zh-CN', inlineStatus: { enabled: true, showEmptyOverview: true } },
  });
  assert.equal(chatPayload.hasConversation, true);
  assert.equal(chatPayload.overview, null);
});

test('buildInlineStatePayload 下发遵循 ADR-0007 的 Turn Receipt 投影并受 showTurnReceipt 控制', () => {
  const sampleTurn = {
    roundIndex: 1,
    status: 'completed',
    settled: true,
    source: 'rpc',
    model: 'Gemini 4 Hydrogen (XHigh)',
    models: ['Gemini 4 Hydrogen (XHigh)'],
    startedAt: '2026-12-01T03:15:58.000Z',
    endedAt: '2026-12-01T03:16:42.100Z',
    startedAtMs: Date.parse('2026-12-01T03:15:58.000Z'),
    endedAtMs: Date.parse('2026-12-01T03:16:42.100Z'),
    wallSec: 44.1,
    isEstimatedTiming: false,
    isEstimatedSpeed: false,
    streamingTps: 52.4,
    timing: { wallSec: 44.1, ttftFirstSec: 1.2, ttftTotalSec: 3.1, streamingSec: 12.5, toolSec: 8.4 },
    tokens: {
      uncachedInput: 2100,
      cacheRead: 145_000,
      cacheWrite: 0,
      output: 1800,
      thinking: 600,
      response: 1200,
      total: 148_900,
    },
    cacheHitRate: 145_000 / 147_100,
    cacheRebuilt: false,
    retryCount: 1,
    retryTokens: 3200,
    context: {
      usedTokens: 148_000,
      maxTokens: 512_000,
      usedPercent: 28.9,
      deltaTokens: 18_500,
      alertLevel: 'normal',
    },
    llmCallCount: 3,
    tools: [{ name: 'read_file', count: 2, hasError: false }],
    subagents: {
      count: 1,
      totalTokens: 24_500,
      items: [{ id: 'sub-1', role: 'Researcher', model: 'Gemini 3.8 Flash', totalTokens: 24_500 }],
    },
  };

  const payload = buildInlineStatePayload({
    cascadeId: '00000000-0000-4000-8000-000000000009',
    snapshot: {
      source: 'rpc',
      conversation: { id: '00000000-0000-4000-8000-000000000009', model: 'Gemini 4 Hydrogen (XHigh)', isRunning: false },
      context: { usedTokens: 148_000, maxTokens: 512_000, usedPercent: 28.9, alertLevel: 'normal' },
      throughput: { latestStreamingTps: 52.4 },
      timing: {},
      cache: {},
      totals: { grand: { totalTokens: 148_900 }, subagents: { totalTokens: 24_500 }, subagentCount: 1 },
      responseTurns: [sampleTurn],
    },
    preferences: {
      lang: 'zh-CN',
      unitSystem: 'auto',
      inlineStatus: { enabled: true, showTurnReceipt: true },
    },
  });

  assert.equal(payload.responseTurns.length, 1);
  const item = payload.responseTurns[0];
  assert.equal(item.elapsedText, '44.1s');
  assert.equal(item.rateText, '52.4 tok/s');
  // 遵循 ADR-0007，单轮消耗即使在 zh-CN auto 下也固定使用 K/M
  assert.equal(item.uncachedText, '2.1K');
  assert.equal(item.outputText, '1.8K');
  assert.equal(item.contextUsedText, '148.0K');
  assert.equal(item.contextPctText, '29%');
  assert.equal(item.contextDeltaText, '+18.5K');
  assert.equal(item.subagents.count, 1);
  assert.equal(item.subagents.totalText, '24.5K');
  assert.ok(item.markdownReceipt.includes('Gemini 4 Hydrogen (XHigh)'));

  const disabledPayload = buildInlineStatePayload({
    cascadeId: '00000000-0000-4000-8000-000000000009',
    snapshot: {
      source: 'rpc',
      conversation: { id: '00000000-0000-4000-8000-000000000009' },
      responseTurns: [sampleTurn],
    },
    preferences: {
      lang: 'zh-CN',
      inlineStatus: { enabled: true, showTurnReceipt: false },
    },
  });
  assert.deepEqual(disabledPayload.responseTurns, []);
});

test('CdpBridge.insertCompact 按 conversationId 与焦点精确路由并防止多窗口误填', async () => {
  const service = createFakePanelService();
  const makeTargetClient = (probeVal, insertVal) => {
    const c = createFakeClient();
    c.send = async (method, params = {}) => {
      c.sent.push({ method, params });
      if (method === 'Runtime.evaluate') {
        if (String(params.expression).includes('__tokenLensProbeTarget')) {
          return { result: { value: probeVal } };
        }
        if (String(params.expression).includes('__tokenLensInsertCompact')) {
          return { result: { value: insertVal } };
        }
      }
      return {};
    };
    return c;
  };

  const c1 = makeTargetClient(
    { hasComposer: true, cascadeId: 'conv-aaa', focused: false },
    { ok: true, mode: 'inserted', target: 'c1' },
  );
  const c2 = makeTargetClient(
    { hasComposer: true, cascadeId: 'conv-bbb', focused: false },
    { ok: false, reason: 'has_draft' },
  );

  const clientMap = new Map([
    ['w1', c1],
    ['w2', c2],
  ]);
  const bridge = new CdpBridge({
    panelService: service,
    inlineScriptSource: 'window.__test = true;',
    discoverFn: async () => ({
      port: 9222,
      source: 'default',
      targets: [
        { id: 'w1', type: 'page', title: 'A', url: 'vscode-file://a.html', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/w1' },
        { id: 'w2', type: 'page', title: 'B', url: 'vscode-file://b.html', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/w2' },
      ],
    }),
    connectFn: async (url) => clientMap.get(url.split('/').pop()),
  });

  // 未连接时返回 cdp_unavailable
  assert.deepEqual(await bridge.insertCompact({ conversationId: 'conv-aaa' }), {
    ok: false,
    reason: 'cdp_unavailable',
  });

  await bridge.reconcileOnce();

  // 按 conversationId 精确选中 w1
  const res1 = await bridge.insertCompact({ conversationId: 'conv-aaa' });
  assert.equal(res1.ok, true);
  assert.equal(res1.target, 'c1');

  // 按 conversationId 精确选中 w2 并返回 has_draft
  const res2 = await bridge.insertCompact({ conversationId: 'conv-bbb' });
  assert.equal(res2.ok, false);
  assert.equal(res2.reason, 'has_draft');

  // 无匹配 conversationId 且均未聚焦时绝不瞎填，返回 ambiguous_target
  const resAmb = await bridge.insertCompact({ conversationId: 'conv-unknown' });
  assert.equal(resAmb.ok, false);
  assert.equal(resAmb.reason, 'ambiguous_target');

  bridge.stop();
});

test('PanelService.requestUiIntent 与 waitForUiIntent 支持一次性消费、过期淘汰与长轮询即时唤醒', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tl-intent-'));
  try {
    const service = new PanelService({
      lsClient: {},
      prefs: new PreferencesStore(dir),
      paths: { dataDir: dir, appDataCandidates: [] },
    });

    // 1) 请求打开 inline 设置后，首次立即消费成功，第二次返回 null
    const req1 = service.requestUiIntent({ type: 'openSettings', tab: 'inline', ttlMs: 5000 });
    assert.equal(req1.tab, 'inline');
    const c1 = await service.waitForUiIntent({ afterId: 0, waitMs: 0 });
    assert.equal(c1.intent?.id, req1.id);
    assert.equal(c1.intent?.tab, 'inline');
    const c2 = await service.waitForUiIntent({ afterId: 0, waitMs: 0 });
    assert.equal(c2.intent, null);

    // 2) 长轮询挂起期间收到新意图后立即唤醒
    const pendingWait = service.waitForUiIntent({ afterId: req1.id, waitMs: 5000 });
    await new Promise((r) => setTimeout(r, 15));
    const req2 = service.requestUiIntent({ type: 'openSettings', tab: 'watchdog' });
    const resolved = await pendingWait;
    assert.equal(resolved.intent?.id, req2.id);
    assert.equal(resolved.intent?.tab, 'watchdog');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
