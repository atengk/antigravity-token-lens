/**
 * response-turns.mjs 单元测试：验证按 USER_INPUT 聚合多步调用、子代理独立分账、未结算防闪烁与中断/离线降级边界。
 *
 * @author Ateng
 * @since 2026-12-01
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { computeMetricsFromProjection, computeMetricsFromTranscript, finalizeSnapshot } from '../metrics.mjs';

test('computeMetricsFromProjection 按 USER_INPUT 聚合成整轮 Response Turn 并保持 snapshot.turns 单步兼容', () => {
  const proj = {
    summary: { status: 'IDLE', stepCount: 8, createdTime: '2026-12-01T03:15:00Z', lastModifiedTime: '2026-12-01T03:17:10Z' },
    steps: [
      { index: 0, type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'DONE', createdAt: '2026-12-01T03:15:00Z' },
      {
        index: 1,
        type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
        status: 'DONE',
        createdAt: '2026-12-01T03:15:01Z',
        viewableAt: '2026-12-01T03:15:02Z',
        finishedGeneratingAt: '2026-12-01T03:15:04Z',
        toolCallCount: 1,
      },
      {
        index: 2,
        type: 'CORTEX_STEP_TYPE_VIEW_FILE',
        status: 'DONE',
        startedAt: '2026-12-01T03:15:04Z',
        completedAt: '2026-12-01T03:15:06Z',
        toolSummary: { name: 'read_file', target: 'app.js', hasError: false },
      },
      {
        index: 3,
        type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
        status: 'DONE',
        createdAt: '2026-12-01T03:15:06Z',
        viewableAt: '2026-12-01T03:15:08Z',
        finishedGeneratingAt: '2026-12-01T03:15:18Z',
        toolCallCount: 0,
      },
      { index: 4, type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'DONE', createdAt: '2026-12-01T03:16:00Z' },
      {
        index: 5,
        type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
        status: 'DONE',
        createdAt: '2026-12-01T03:16:01Z',
        viewableAt: '2026-12-01T03:16:03Z',
        finishedGeneratingAt: '2026-12-01T03:16:08Z',
        toolCallCount: 1,
      },
      {
        index: 6,
        type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
        status: 'DONE',
        startedAt: '2026-12-01T03:16:08Z',
        completedAt: '2026-12-01T03:16:12Z',
        toolSummary: { name: 'run_command', target: 'node --test', hasError: true, exitCode: 1 },
      },
      {
        index: 7,
        type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
        status: 'DONE',
        createdAt: '2026-12-01T03:16:12Z',
        viewableAt: '2026-12-01T03:16:13Z',
        finishedGeneratingAt: '2026-12-01T03:16:23Z',
        toolCallCount: 0,
      },
    ],
    generatorMetadata: [
      {
        index: 0,
        stepIndices: [1, 2],
        model: 'MODEL_PLACEHOLDER_M528',
        timeToFirstToken: '1.0s',
        streamingDuration: '2.0s',
        usage: { inputTokens: 1000, cacheReadTokens: 9000, outputTokens: 100, thinkingOutputTokens: 40, responseOutputTokens: 60 },
        contextWindow: { estimatedTokensUsed: 10000, maxContextTokens: 512000 },
      },
      {
        index: 1,
        stepIndices: [3],
        model: 'MODEL_PLACEHOLDER_M528',
        timeToFirstToken: '2.0s',
        streamingDuration: '10.0s',
        usage: { inputTokens: 500, cacheReadTokens: 10000, outputTokens: 1100, thinkingOutputTokens: 300, responseOutputTokens: 800 },
        contextWindow: { estimatedTokensUsed: 10500, maxContextTokens: 512000 },
      },
      {
        index: 2,
        stepIndices: [5, 6],
        model: 'MODEL_PLACEHOLDER_M528',
        timeToFirstToken: '2.0s',
        streamingDuration: '5.0s',
        retrySummary: { count: 1, inputTokens: 2000, cacheReadTokens: 0, outputTokens: 50 },
        usage: { inputTokens: 1200, cacheReadTokens: 11000, outputTokens: 250 },
        contextWindow: { estimatedTokensUsed: 12200, maxContextTokens: 512000 },
      },
      {
        index: 3,
        stepIndices: [7],
        model: 'MODEL_PLACEHOLDER_M532',
        timeToFirstToken: '1.0s',
        streamingDuration: '10.0s',
        usage: { inputTokens: 1500, cacheReadTokens: 12000, outputTokens: 750 },
        contextWindow: { estimatedTokensUsed: 13500, maxContextTokens: 512000 },
      },
    ],
  };

  const metrics = computeMetricsFromProjection('conv-rt', proj, { warnAt: 70, criticalAt: 85 });

  // 既有 turns 必须仍保持 4 条单次 PLANNER_RESPONSE 记录不变
  assert.equal(metrics.turns.length, 4);
  assert.equal(metrics.responseTurns.length, 2);

  const r1 = metrics.responseTurns[0];
  assert.equal(r1.roundIndex, 1);
  assert.equal(r1.status, 'completed');
  assert.equal(r1.settled, true);
  assert.equal(r1.isEstimatedTiming, false);
  assert.equal(r1.wallSec, 18); // 03:15:00 -> 03:15:18
  // 加权流式速率: (100 + 1100) / (2 + 10) = 100 tok/s
  assert.equal(r1.streamingTps, 100);
  assert.equal(r1.tokens.uncachedInput, 1500);
  assert.equal(r1.tokens.cacheRead, 19000);
  assert.equal(r1.tokens.output, 1200);
  assert.equal(r1.tokens.thinking, 340);
  assert.equal(r1.tokens.response, 860);
  assert.equal(r1.timing.ttftFirstSec, 1.0);
  assert.equal(r1.timing.ttftTotalSec, 3.0);
  assert.equal(r1.timing.toolSec, 2.0);
  assert.equal(r1.context.usedTokens, 10500);
  assert.equal(r1.context.deltaTokens, null);

  // 第 2 轮虽然工具报错一次但后续恢复完成，状态应为 completed 且累计重试与上下文增长
  const r2 = metrics.responseTurns[1];
  assert.equal(r2.roundIndex, 2);
  assert.equal(r2.status, 'completed');
  assert.equal(r2.wallSec, 23); // 03:16:00 -> 03:16:23
  assert.equal(r2.retryCount, 1);
  assert.equal(r2.retryTokens, 2050);
  assert.deepEqual(r2.models, ['Gemini 4 Hydrogen (XHigh)', 'Gemini 4 Neon (High)']);
  assert.equal(r2.context.usedTokens, 13500);
  assert.equal(r2.context.deltaTokens, 3000);
});

test('finalizeSnapshot 将子代理按步骤与时间窗独立归因而不污染主回合速率与 Token', () => {
  const primary = computeMetricsFromProjection(
    'conv-parent',
    {
      summary: { status: 'IDLE', stepCount: 3 },
      steps: [
        { index: 0, type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'DONE', createdAt: '2026-12-01T04:00:00Z' },
        {
          index: 1,
          type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
          status: 'DONE',
          createdAt: '2026-12-01T04:00:01Z',
          finishedGeneratingAt: '2026-12-01T04:00:25Z',
          invokeSubagent: { id: 'tc-1', role: 'Code Explorer', typeName: 'research' },
        },
      ],
      generatorMetadata: [
        {
          index: 0,
          stepIndices: [1],
          model: 'MODEL_PLACEHOLDER_M528',
          timeToFirstToken: '1.0s',
          streamingDuration: '4.0s',
          usage: { inputTokens: 800, cacheReadTokens: 5000, outputTokens: 400 },
        },
      ],
    },
    { warnAt: 70, criticalAt: 85 },
  );

  const snapshot = finalizeSnapshot(primary, [
    {
      id: 'sub-1',
      parentId: 'conv-parent',
      role: 'Code Explorer',
      typeName: 'research',
      model: 'Gemini 3.8 Flash (High)',
      status: 'IDLE',
      createdAt: '2026-12-01T04:00:03Z',
      updatedAt: '2026-12-01T04:00:20Z',
      totalTokens: 25_000,
      totals: { uncachedInput: 5000, cacheRead: 19000, cacheWrite: 0, output: 1000, totalTokens: 25_000 },
    },
  ]);

  const rt = snapshot.responseTurns[0];
  assert.equal(rt.tokens.uncachedInput, 800);
  assert.equal(rt.tokens.output, 400);
  assert.equal(rt.streamingTps, 100);
  assert.equal(rt.subagents.count, 1);
  assert.equal(rt.subagents.totalTokens, 25_000);
  assert.equal(rt.subagents.items[0].role, 'Code Explorer');
});

test('running / preflight 空档保持 settled:false，中断有消费回合标记 interrupted 且无消耗不生成回执', () => {
  const mRunning = computeMetricsFromProjection(
    'conv-run',
    {
      summary: { status: 'CASCADE_RUN_STATUS_RUNNING', stepCount: 3 },
      steps: [
        { index: 0, type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'DONE', createdAt: '2026-12-01T04:10:00Z' },
        { index: 1, type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'GENERATING', createdAt: '2026-12-01T04:10:02Z' },
      ],
      generatorMetadata: [
        {
          index: 0,
          stepIndices: [1],
          model: 'MODEL_PLACEHOLDER_M528',
          usage: { inputTokens: 1000, outputTokens: 200 },
        },
      ],
    },
    { warnAt: 70, criticalAt: 85 },
  );
  assert.equal(mRunning.responseTurns[0].settled, false);
  assert.equal(mRunning.responseTurns[0].status, 'running');

  const mInterrupted = computeMetricsFromProjection(
    'conv-cancel',
    {
      summary: { status: 'IDLE', stepCount: 4 },
      steps: [
        { index: 0, type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'DONE', createdAt: '2026-12-01T04:10:00Z' },
        {
          index: 1,
          type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
          status: 'CANCELLED',
          createdAt: '2026-12-01T04:10:01Z',
          completedAt: '2026-12-01T04:10:09Z',
        },
        // 第 2 轮尚未产生任何模型消耗就被取消 -> 不应生成空回执
        { index: 2, type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'DONE', createdAt: '2026-12-01T04:11:00Z' },
        { index: 3, type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CANCELLED', createdAt: '2026-12-01T04:11:01Z' },
      ],
      generatorMetadata: [
        {
          index: 0,
          stepIndices: [1],
          model: 'MODEL_PLACEHOLDER_M528',
          streamingDuration: '8.0s',
          usage: { inputTokens: 1000, cacheReadTokens: 2000, outputTokens: 320 },
        },
      ],
    },
    { warnAt: 70, criticalAt: 85 },
  );

  assert.equal(mInterrupted.responseTurns.length, 1);
  assert.equal(mInterrupted.responseTurns[0].settled, true);
  assert.equal(mInterrupted.responseTurns[0].status, 'interrupted');
  assert.equal(mInterrupted.responseTurns[0].wallSec, 9);
});

test('computeMetricsFromTranscript 离线模式下绝不跨越下一轮 USER_INPUT 边界虚构耗时与速率', () => {
  const local = {
    modelHint: 'Gemini 4 Hydrogen (XHigh)',
    steps: [
      { stepIndex: 0, type: 'USER_INPUT', createdAt: '2026-12-01T03:00:00Z', createdAtMs: Date.parse('2026-12-01T03:00:00Z') },
      {
        stepIndex: 1,
        type: 'PLANNER_RESPONSE',
        createdAt: '2026-12-01T03:00:25Z',
        createdAtMs: Date.parse('2026-12-01T03:00:25Z'),
        inputTokens: 3000,
        cacheReadTokens: 12000,
        outputTokens: 500,
      },
      // 下一轮用户输入相隔 20 分钟，绝不能计入上一轮耗时
      { stepIndex: 2, type: 'USER_INPUT', createdAt: '2026-12-01T03:20:00Z', createdAtMs: Date.parse('2026-12-01T03:20:00Z') },
      {
        stepIndex: 3,
        type: 'PLANNER_RESPONSE',
        createdAt: '2026-12-01T03:20:05Z',
        createdAtMs: Date.parse('2026-12-01T03:20:05Z'),
        inputTokens: 1000,
        cacheReadTokens: 15000,
        outputTokens: 300,
      },
    ],
  };

  const m = computeMetricsFromTranscript('conv-offline', local, { warnAt: 70, criticalAt: 85 });
  assert.equal(m.responseTurns.length, 2);
  assert.equal(m.responseTurns[0].isEstimatedTiming, true);
  assert.equal(m.responseTurns[0].wallSec, 25);
  assert.equal(m.responseTurns[0].streamingTps, null);
  assert.equal(m.responseTurns[1].wallSec, 5);
});
