---
status: accepted
---

# 平行新增 Response Turn 回执聚合与被动 CDP 宁缺毋滥页脚锚定

在 [ADR-0008](./0008-passive-cdp-inline-composer-bridge.md) 与 [ADR-0009](./0009-empty-state-overview-canvas.md) 通过被动本机回环 CDP 落地输入框内嵌状态栏与新对话概览看板后，用户需要在长对话回翻与单轮结束时直接在每条 AI 回复左下角获得不可变的回合账单与执行时间范围（`Turn Receipt`）。为同时兼容既有面板单步诊断契约与多步工具调用的真实交互边界，Token Lens 采用三项核心设计：**后端平行构建 `USER_INPUT` 切分的 `responseTurns` 聚合视图而不改写 `snapshot.turns`、主回合与派生子代理分账归因、以及前端独立模块 `inline-turn-receipt.js` 的「宁缺毋滥」防错位页脚锚定**。

## Considered Options

- **直接改造 `snapshot.turns` 为按用户回合聚合**：会导致辅助面板「逐轮明细」页签失去单次 `PLANNER_RESPONSE` 的缓存断崖与工具步骤观测能力，引发既有契约与测试破坏性回归。
- **将子代理消耗直接混入主回合 `↑/↓` 与 `tok/s`**：子代理拥有独立上下文窗口与异构模型，混算会破坏单轮 `↑未命中 ↓输出` 与主会话 `Context Used` 的口径一致性。
- **按简单数组下标强行对齐页面消息页脚或修补 `app.asar`**：长对话虚拟滚动、检查点回退或未渲染页脚的中途报错步会导致跨回合数据串台，且修补客户端文件违背零篡改原则。
- **平行 `responseTurns` + 主子分账 + 宁缺毋滥末端逆序校验对齐**：既保留单步明细兼容，又在多步工具与重试场景下还原整轮真实消耗与起止时间；当 DOM 结构或计数无法确信一一对应时宁可跳过存疑旧回合，绝不误标错误数据。

## Consequences

- `metrics.mjs` 与 `response-turns.mjs` 保持 `snapshot.turns` 原样不变，新增 `responseTurns` 字段供 `cdp-bridge.mjs` 裁剪投影并经只读页桥传给 `inline-turn-receipt.js`。
- 回合耗时严格等于 `endedAt - startedAt` 端到端墙钟时长，流式速率取轮内有效模型步的加权平均；新回复若末步账单尚未落盘则短暂等待结算，避免出现 `0 tok` 闪烁。
- 遵循 [ADR-0007](./0007-split-context-and-statistics-unit-systems.md)，单轮 `↑未命中 ↓输出` 与当时上下文水位固定采用 `K / M` 规格单位，并受面板内嵌页「回合回执」独立开关与主开关统一控制。
