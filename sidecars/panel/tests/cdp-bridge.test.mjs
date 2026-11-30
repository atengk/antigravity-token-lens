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

  // 1) 拒绝非白名单写操作
  client.emitEvent('Runtime.bindingCalled', {
    name: '__tokenLensCall',
    payload: JSON.stringify({ reqId: 'r-bad', action: 'updatePreferences', patch: { lang: 'en' } }),
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(service.calls.updatePrefs, 0);
  const badEval = client.sent.filter((s) => s.method === 'Runtime.evaluate').at(-1);
  assert.ok(badEval.params.expression.includes('"forbidden_action"'));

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
