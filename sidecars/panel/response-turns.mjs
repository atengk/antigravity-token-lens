/**
 * Response Turn（响应回合）聚合与子代理分账模块，按 USER_INPUT 边界汇总整轮耗时、吞吐率、消耗与上下文水位。
 *
 * @author Ateng
 * @since 2026-12-01
 */

const MIN_VALID_STREAMING_SEC = 0.05;
const RECENT_SETTLE_GRACE_MS = 5000;

function parseIsoMs(value) {
  if (typeof value !== 'string' || !value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function isPendingStepStatus(status) {
  const s = String(status || '');
  if (/RUNNING|GENERATING|RETRY/i.test(s)) return true;
  return /WAITING/i.test(s) && !/WAITING_FOR_USER/i.test(s);
}

function isRetryOrErrorStep(step) {
  if (!step) return false;
  const type = String(step.type || '');
  const status = String(step.status || '');
  return (
    type.includes('ERROR_MESSAGE') ||
    type.includes('RETRY') ||
    /RETRY/i.test(status) ||
    Boolean(step.errorSummary)
  );
}

function resolveAlertLevel(usedPercent, preferences) {
  if (typeof usedPercent !== 'number' || !Number.isFinite(usedPercent)) return 'normal';
  const warnAt = preferences?.warnAt ?? 70;
  const criticalAt = preferences?.criticalAt ?? 85;
  if (usedPercent >= criticalAt) return 'critical';
  if (usedPercent >= warnAt) return 'warn';
  return 'normal';
}

function splitStepRanges(steps) {
  if (!Array.isArray(steps) || steps.length === 0) return [];
  const ranges = [];
  let cur = null;

  for (let i = 0; i < steps.length; i++) {
    const st = steps[i];
    const type = String(st?.type || '');
    if (type.includes('USER_INPUT')) {
      if (cur) {
        cur.endIdx = i - 1;
        ranges.push(cur);
      }
      cur = { startIdx: i, endIdx: i, userStep: st };
    } else if (!cur) {
      cur = { startIdx: 0, endIdx: i, userStep: null };
    } else {
      cur.endIdx = i;
    }
  }
  if (cur) {
    cur.endIdx = steps.length - 1;
    ranges.push(cur);
  }
  return ranges;
}

function collectRoundTools(roundTurns, sliceSteps) {
  const byTool = new Map();
  let hadSliceTools = false;
  for (const st of sliceSteps) {
    const t = st?.toolSummary;
    if (!t) continue;
    hadSliceTools = true;
    const prev = byTool.get(t.name) || { name: t.name, count: 0, hasError: false };
    prev.count += 1;
    if (t.hasError) prev.hasError = true;
    byTool.set(t.name, prev);
  }
  if (!hadSliceTools) {
    for (const turn of roundTurns) {
      for (const t of turn.tools || []) {
        const prev = byTool.get(t.name) || { name: t.name, count: 0, hasError: false };
        prev.count += t.count || 1;
        if (t.hasError) prev.hasError = true;
        byTool.set(t.name, prev);
      }
    }
  }
  return [...byTool.values()];
}

function computeRpcRoundTiming(sliceSteps, roundTurns, gms) {
  let startedAtMs = parseIsoMs(sliceSteps[0]?.createdAt);
  if (startedAtMs === null) {
    for (const st of sliceSteps) {
      const ms = parseIsoMs(st?.createdAt) ?? parseIsoMs(st?.startedAt);
      if (ms !== null) {
        startedAtMs = ms;
        break;
      }
    }
  }
  if (startedAtMs === null && Array.isArray(gms)) {
    const firstTurn = roundTurns[0];
    const matchedGm = gms.find((g) => (g.stepIndices || []).includes(firstTurn?.stepIndex));
    startedAtMs = parseIsoMs(matchedGm?.chatStartCreatedAt);
  }

  let explicitEndMs = null;
  let fallbackEndMs = null;
  for (const st of sliceSteps) {
    if (String(st?.type || '').includes('USER_INPUT')) {
      const created = parseIsoMs(st?.createdAt);
      if (created !== null) fallbackEndMs = Math.max(fallbackEndMs ?? created, created);
      continue;
    }
    const endCandidates = [
      parseIsoMs(st?.finishedGeneratingAt),
      parseIsoMs(st?.completedAt),
    ].filter((v) => v !== null);
    for (const v of endCandidates) {
      explicitEndMs = explicitEndMs === null ? v : Math.max(explicitEndMs, v);
    }
    const softCandidates = [
      parseIsoMs(st?.viewableAt),
      parseIsoMs(st?.createdAt),
      parseIsoMs(st?.startedAt),
    ].filter((v) => v !== null);
    for (const v of softCandidates) {
      fallbackEndMs = fallbackEndMs === null ? v : Math.max(fallbackEndMs, v);
    }
  }

  const endedAtMs = explicitEndMs ?? fallbackEndMs;
  const isEstimatedTiming = explicitEndMs === null;

  let toolSec = 0;
  for (const st of sliceSteps) {
    if (!st?.toolSummary) continue;
    const sMs = parseIsoMs(st.startedAt);
    const eMs = parseIsoMs(st.completedAt);
    if (sMs !== null && eMs !== null && eMs >= sMs) {
      const dur = (eMs - sMs) / 1000;
      if (dur <= 3600) toolSec += dur;
    }
  }

  return {
    startedAtMs,
    endedAtMs: startedAtMs !== null && endedAtMs !== null ? Math.max(startedAtMs, endedAtMs) : endedAtMs,
    isEstimatedTiming,
    toolSec,
  };
}

function computeTranscriptRoundTiming(sliceSteps, roundTurns) {
  let startedAtMs = null;
  let endedAtMs = null;
  for (const st of sliceSteps) {
    const ms = typeof st?.createdAtMs === 'number' ? st.createdAtMs : parseIsoMs(st?.createdAt);
    if (ms === null) continue;
    if (startedAtMs === null) startedAtMs = ms;
    endedAtMs = endedAtMs === null ? ms : Math.max(endedAtMs, ms);
  }

  // 在离线 transcript 中绝不跨越后续 USER_INPUT 边界估算末步时长
  const lastStepIdx = sliceSteps.at(-1)?.stepIndex ?? sliceSteps.at(-1)?.index ?? null;
  const cleanTurns = roundTurns.map((t) => {
    if (lastStepIdx !== null && t.stepIndex >= lastStepIdx) {
      return { ...t, streamingSec: null, streamingTps: null };
    }
    return t;
  });

  return {
    startedAtMs,
    endedAtMs: startedAtMs !== null && endedAtMs !== null ? Math.max(startedAtMs, endedAtMs) : endedAtMs,
    isEstimatedTiming: true,
    toolSec: 0,
    adjustedTurns: cleanTurns,
  };
}

function resolveRoundSettlement({
  sliceSteps,
  roundTurns,
  isLastRound,
  conversationIsRunning,
  summaryStatus,
  latestGmPendingPreflight,
  endedAtMs,
  isTranscript,
  nowMs,
}) {
  const plannerSteps = sliceSteps.filter((s) => String(s?.type || '').includes('PLANNER_RESPONSE'));
  const lastStep = sliceSteps.at(-1) || null;
  const lastPlanner = plannerSteps.at(-1) || null;
  const lastStepStatus = String(lastStep?.status || '');
  const lastPlannerStatus = String(lastPlanner?.status || '');
  const convStatusStr = String(summaryStatus || '');

  const hasPendingStep = sliceSteps.some((s) => isPendingStepStatus(s?.status));
  const isCancelled =
    /CANCEL/i.test(lastStepStatus) ||
    /CANCEL/i.test(lastPlannerStatus) ||
    (isLastRound && /CANCEL/i.test(convStatusStr));
  const isFailed =
    !isCancelled &&
    ((lastStep && (isRetryOrErrorStep(lastStep) || /ERROR|FAIL/i.test(lastStepStatus))) ||
      (isLastRound && /ERROR|FAIL/i.test(convStatusStr) && !/DONE|COMPLETED/i.test(lastPlannerStatus)));

  let settled = true;
  let status = isCancelled ? 'interrupted' : isFailed ? 'failed' : 'completed';

  if (!isTranscript && isLastRound) {
    if (conversationIsRunning || hasPendingStep || latestGmPendingPreflight) {
      settled = false;
      status = 'running';
    } else if (lastPlanner && roundTurns.length > 0) {
      const lastTurnStepIdx = roundTurns.at(-1).stepIndex;
      const isCleanDone = /DONE|COMPLETED/i.test(lastPlannerStatus);
      const isFresh = endedAtMs !== null && nowMs - endedAtMs < RECENT_SETTLE_GRACE_MS;
      if (lastPlanner.index > lastTurnStepIdx && isCleanDone && isFresh) {
        settled = false;
        status = 'running';
      }
    }
  }

  return { settled, status };
}

function collectRoundSubagentHints(sliceSteps, localSubagentCalls = []) {
  const hints = [];
  const byStep = new Map();
  for (const call of localSubagentCalls || []) {
    if (Number.isInteger(call?.stepIndex)) {
      byStep.set(call.stepIndex, call);
    }
  }
  for (const st of sliceSteps) {
    const idx = st?.index ?? st?.stepIndex;
    const inv = st?.invokeSubagent || byStep.get(idx) || null;
    if (!inv) continue;
    hints.push({
      conversationId: inv.conversationId || null,
      role: inv.role || '',
      typeName: inv.typeName || '',
      createdAtMs: typeof st?.createdAtMs === 'number' ? st.createdAtMs : parseIsoMs(st?.createdAt),
    });
  }
  return hints;
}

/**
 * 基于已计算的单步模型调用记录（chronologicalTurns）与完整步骤流，按 USER_INPUT 边界聚合 Response Turn 回执。
 *
 * @param {object} params 聚合参数
 * @param {Array<object>} [params.steps=[]] 按序排列的 Trajectory/Transcript 步骤数组
 * @param {Array<object>} [params.chronologicalTurns=[]] 按时间正序排列的底层 PLANNER_RESPONSE 记录
 * @param {Array<object>} [params.generatorMetadata=[]] 可选 RPC generatorMetadata（用于补充首轮起始时间）
 * @param {number|null} [params.maxTokens=null] 会话有效上下文上限
 * @param {object} [params.preferences={}] 用户偏好配置
 * @param {boolean} [params.isRunning=false] 当前会话是否仍在运行
 * @param {string} [params.summaryStatus=''] 会话运行状态字符串
 * @param {boolean} [params.latestGmPendingPreflight=false] 末尾模型调用是否处于尚未拿到实测账单的空档期
 * @param {boolean} [params.isTranscript=false] 是否为离线 transcript.jsonl 兜底模式
 * @param {Array<object>} [params.localSubagentCalls=[]] transcript 解析出的子代理调用线索
 * @param {number} [params.nowMs=Date.now()] 当前毫秒时间戳（用于测试注入）
 * @return {Array<object>} 按时间正序排列的 Response Turn 数组
 */
export function buildResponseTurns({
  steps = [],
  chronologicalTurns = [],
  generatorMetadata = [],
  maxTokens = null,
  preferences = {},
  isRunning = false,
  summaryStatus = '',
  latestGmPendingPreflight = false,
  isTranscript = false,
  localSubagentCalls = [],
  nowMs = Date.now(),
} = {}) {
  const ranges = splitStepRanges(steps);
  if (ranges.length === 0 || !Array.isArray(chronologicalTurns) || chronologicalTurns.length === 0) {
    return [];
  }

  const results = [];
  let prevContextUsed = null;

  for (let rIdx = 0; rIdx < ranges.length; rIdx++) {
    const range = ranges[rIdx];
    const isLastRound = rIdx === ranges.length - 1;
    const sliceSteps = steps.slice(range.startIdx, range.endIdx + 1);
    const startStepPos = sliceSteps[0]?.index ?? sliceSteps[0]?.stepIndex ?? range.startIdx;
    const endStepPos = sliceSteps.at(-1)?.index ?? sliceSteps.at(-1)?.stepIndex ?? range.endIdx;

    const rawRoundTurns = chronologicalTurns.filter(
      (t) => typeof t.stepIndex === 'number' && t.stepIndex >= startStepPos && t.stepIndex <= endStepPos,
    );
    if (rawRoundTurns.length === 0) continue;

    const timingInfo = isTranscript
      ? computeTranscriptRoundTiming(sliceSteps, rawRoundTurns)
      : computeRpcRoundTiming(sliceSteps, rawRoundTurns, generatorMetadata);

    const roundTurns = timingInfo.adjustedTurns || rawRoundTurns;
    const settlement = resolveRoundSettlement({
      sliceSteps,
      roundTurns,
      isLastRound,
      conversationIsRunning: isRunning,
      summaryStatus,
      latestGmPendingPreflight,
      endedAtMs: timingInfo.endedAtMs,
      isTranscript,
      nowMs,
    });

    let uncachedInput = 0;
    let cacheRead = 0;
    let cacheWrite = 0;
    let output = 0;
    let thinking = 0;
    let response = 0;
    let retryCount = 0;
    let retryTokens = 0;
    let cacheRebuilt = false;
    let validStreamSec = 0;
    let validStreamOut = 0;
    let ttftSum = 0;
    let ttftCount = 0;
    let firstTtftSec = null;
    const models = [];
    const seenModels = new Set();

    for (const t of roundTurns) {
      uncachedInput += t.inputTokens || 0;
      cacheRead += t.cacheReadTokens || 0;
      cacheWrite += t.cacheWriteTokens || 0;
      output += t.outputTokens || 0;
      thinking += t.thinkingTokens || 0;
      response += t.responseTokens ?? Math.max(0, (t.outputTokens || 0) - (t.thinkingTokens || 0));
      retryCount += t.retryCount || 0;
      retryTokens += t.retryTokens || 0;
      if (t.cacheRebuilt) cacheRebuilt = true;

      if (t.model && !seenModels.has(t.model)) {
        seenModels.add(t.model);
        models.push(t.model);
      }

      if (typeof t.ttftSec === 'number' && Number.isFinite(t.ttftSec)) {
        ttftSum += t.ttftSec;
        ttftCount++;
        if (firstTtftSec === null) firstTtftSec = t.ttftSec;
      }

      if (
        typeof t.streamingSec === 'number' &&
        Number.isFinite(t.streamingSec) &&
        t.streamingSec >= MIN_VALID_STREAMING_SEC &&
        t.streamingTps !== null
      ) {
        validStreamSec += t.streamingSec;
        validStreamOut += t.outputTokens || 0;
      }
    }

    const streamingTps = validStreamSec >= MIN_VALID_STREAMING_SEC ? validStreamOut / validStreamSec : null;
    const cacheBase = uncachedInput + cacheRead;
    const cacheHitRate = cacheBase > 0 ? cacheRead / cacheBase : null;
    const totalTokens = uncachedInput + cacheRead + cacheWrite + output;

    const lastTurn = roundTurns.at(-1);
    const contextUsedTokens =
      typeof lastTurn?.contextSnapshotTokens === 'number' && Number.isFinite(lastTurn.contextSnapshotTokens)
        ? lastTurn.contextSnapshotTokens
        : null;
    const contextUsedPercent =
      contextUsedTokens !== null && maxTokens ? Math.min(999, (contextUsedTokens / maxTokens) * 100) : null;
    const contextDeltaTokens =
      contextUsedTokens !== null && prevContextUsed !== null ? contextUsedTokens - prevContextUsed : null;
    if (contextUsedTokens !== null) {
      prevContextUsed = contextUsedTokens;
    }

    const wallSec =
      timingInfo.startedAtMs !== null && timingInfo.endedAtMs !== null
        ? Math.max(0, (timingInfo.endedAtMs - timingInfo.startedAtMs) / 1000)
        : null;

    results.push({
      roundIndex: results.length + 1,
      userStepIndex: range.userStep ? (range.userStep.index ?? range.userStep.stepIndex ?? range.startIdx) : startStepPos,
      lastStepIndex: endStepPos,
      status: settlement.status,
      settled: settlement.settled,
      source: isTranscript ? 'transcript' : 'rpc',
      model: lastTurn?.model || models.at(-1) || 'Unknown',
      models,
      startedAt: timingInfo.startedAtMs !== null ? new Date(timingInfo.startedAtMs).toISOString() : null,
      endedAt: timingInfo.endedAtMs !== null ? new Date(timingInfo.endedAtMs).toISOString() : null,
      startedAtMs: timingInfo.startedAtMs,
      endedAtMs: timingInfo.endedAtMs,
      wallSec,
      isEstimatedTiming: timingInfo.isEstimatedTiming,
      isEstimatedSpeed: roundTurns.some((t) => t.estimatedSpeed),
      streamingTps,
      timing: {
        wallSec,
        ttftFirstSec: firstTtftSec,
        ttftTotalSec: ttftCount > 0 ? ttftSum : null,
        streamingSec: validStreamSec > 0 ? validStreamSec : null,
        toolSec: timingInfo.toolSec > 0 ? timingInfo.toolSec : 0,
      },
      tokens: {
        uncachedInput,
        cacheRead,
        cacheWrite,
        output,
        thinking,
        response,
        total: totalTokens,
      },
      cacheHitRate,
      cacheRebuilt,
      retryCount,
      retryTokens,
      context: {
        usedTokens: contextUsedTokens,
        maxTokens,
        usedPercent: contextUsedPercent,
        deltaTokens: contextDeltaTokens,
        alertLevel: resolveAlertLevel(contextUsedPercent, preferences),
      },
      llmCallCount: roundTurns.length,
      tools: collectRoundTools(roundTurns, sliceSteps),
      subagentHints: collectRoundSubagentHints(sliceSteps, localSubagentCalls),
      subagents: { count: 0, totalTokens: 0, items: [] },
    });
  }

  return results;
}

/**
 * 在 finalizeSnapshot 阶段将派生子代理按精确 ID、步骤角色及起止时间窗独立归因至对应 Response Turn。
 * 主回合自身 Token 与速率口径严格保持纯净，不被子代理混算。
 *
 * @param {Array<object>} responseTurns 已聚合的 Response Turn 数组
 * @param {Array<object>} [subagentSummaries=[]] 派生子代理摘要列表
 * @return {Array<object>} 归因完成后的 Response Turn 数组（剥离内部 hints）
 */
export function attachSubagentsToResponseTurns(responseTurns, subagentSummaries = []) {
  if (!Array.isArray(responseTurns) || responseTurns.length === 0) return [];
  const subs = Array.isArray(subagentSummaries) ? subagentSummaries : [];
  const usedSubIds = new Set();

  const buckets = responseTurns.map((rt) => ({
    turn: rt,
    matched: [],
  }));

  const pushMatch = (bucket, sub) => {
    if (!sub || usedSubIds.has(sub.id)) return;
    usedSubIds.add(sub.id);
    bucket.matched.push({
      id: sub.id,
      role: sub.role || sub.typeName || sub.id?.slice(0, 8) || 'Subagent',
      typeName: sub.typeName || 'subagent',
      model: sub.model || null,
      status: sub.status || 'IDLE',
      totalTokens: Number(sub.totalTokens) || 0,
    });
  };

  // 1. 精确 ID 匹配（主要来自离线 transcript 解析出的 conversationId）
  for (const bucket of buckets) {
    for (const hint of bucket.turn.subagentHints || []) {
      if (!hint.conversationId) continue;
      const found = subs.find((s) => s.id === hint.conversationId && !usedSubIds.has(s.id));
      if (found) pushMatch(bucket, found);
    }
  }

  // 2. 基于步骤 invokeSubagent 的 role/typeName 与回合起止时间窗归因
  for (const bucket of buckets) {
    const rt = bucket.turn;
    const startMs = rt.startedAtMs;
    const endMs = rt.endedAtMs;
    for (const hint of bucket.turn.subagentHints || []) {
      if (hint.conversationId) continue;
      const roleProbe = String(hint.role || '').trim().toLowerCase();
      const typeProbe = String(hint.typeName || '').trim().toLowerCase();
      const cand = subs.find((s) => {
        if (usedSubIds.has(s.id)) return false;
        const subCreatedMs = parseIsoMs(s.createdAt) ?? parseIsoMs(s.updatedAt);
        const subUpdatedMs = parseIsoMs(s.updatedAt) ?? subCreatedMs;
        if (startMs !== null && endMs !== null && subCreatedMs !== null) {
          if (subCreatedMs < startMs - 2000) return false;
          if (subCreatedMs > endMs + 5000 && (subUpdatedMs === null || subUpdatedMs > endMs + 10000)) {
            return false;
          }
        }
        const sRole = String(s.role || '').trim().toLowerCase();
        const sType = String(s.typeName || '').trim().toLowerCase();
        if (roleProbe && sRole && sRole === roleProbe) return true;
        if (typeProbe && sType && sType === typeProbe) return true;
        return !roleProbe && !typeProbe;
      });
      if (cand) pushMatch(bucket, cand);
    }
  }

  // 3. 纯时间窗兜底：若子代理创建时刻严格落入唯一某轮窗口内，归入该轮
  for (const sub of subs) {
    if (usedSubIds.has(sub.id)) continue;
    const subCreatedMs = parseIsoMs(sub.createdAt);
    if (subCreatedMs === null) continue;
    const hit = buckets.find((b) => {
      const sMs = b.turn.startedAtMs;
      const eMs = b.turn.endedAtMs;
      return sMs !== null && eMs !== null && subCreatedMs >= sMs - 1000 && subCreatedMs <= eMs + 2000;
    });
    if (hit) pushMatch(hit, sub);
  }

  return buckets.map(({ turn, matched }) => {
    const { subagentHints: _hints, ...clean } = turn;
    const totalTokens = matched.reduce((acc, m) => acc + (m.totalTokens || 0), 0);
    return {
      ...clean,
      subagents: {
        count: matched.length,
        totalTokens,
        items: matched,
      },
    };
  });
}
