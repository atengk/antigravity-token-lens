---
status: accepted
---

# 空白新对话主画布非破坏式替换为新对话概览看板并全端补齐「全部」账本周期

在 [ADR-0008](./0008-passive-cdp-inline-composer-bridge.md) 通过被动本机回环 CDP 注入输入框内嵌状态栏后，Antigravity 新建对话空白主画布中央仍仅显示宿主默认 Logo 与问候语，空间利用率低，且用户在该阶段正需要对比多组 `Quota Group` 余量、预选模型预期上下文容量与全周期 `Usage Ledger` 用量趋势。因此，Token Lens 在既有被动 CDP 桥基础上新增独立模块 `inline-overview.js`，以**非破坏式隐藏宿主原生欢迎节点 + Shadow DOM 左右双栏布局（`New-Chat Overview Canvas`）**替代该空白区域，并同步在 `Usage Ledger` 后端、辅助面板与新对话看板中补齐 **`全部 (all)`** 周期统计（随历史跨度自适应日/月/年分桶）。

## Considered Options

- **仅保留输入框底部状态栏或在其下方追加静态文字**：无法利用主画布空间同时展示全配额组对比与趋势图，且只读单个配额组易漏掉跨模型家族选择依据。
- **直接移除宿主原生欢迎区 DOM 节点**：容易在用户输入首条消息或切换历史会话时触发宿主 React 节点卸载冲突（`removeChild` 异常），且停用或断连后无法无损恢复原生界面。
- **在空白新对话就地开放设置与强刷配额接口**：违背 ADR-0008 页桥严格只读隔离与 `force: false` 防风控节流原则。
- **非破坏式样式隐藏 + 独立 Shadow DOM 模块外拆 + 严格只读缓存复用**：定位欢迎区后仅保存并切换其 `display` 样式，以独立 `Shadow DOM` 挂载左右双栏概览看板；停用、断连或进入对话流时即时还原原生 DOM 并卸载看板，预选模型容量通过 `Pre-Chat Context Estimate` 显式标注“参考/自定义”以区分运行时 `Host Effective Limit`。

## Consequences

- 保持对宿主客户端零源码篡改与零 React 树破坏风险；通过 `ResizeObserver` 监听聊天区域实际宽度实现左右双栏与窄屏单列自适应，避免侧栏开启时发生挤压错位。
- 维持 CDP 页桥严格只读边界：新对话看板的周期切换（`日 / 周 / 月 / 年 / 全部`）与柱条下钻全部通过只读 `getInlineState` 复用后端 `UsageLedgerStore` 与 `Quota` 缓存（`force: false`），不暴露写配置或告警触发能力。
- 预选模型尚未启动会话轨迹时，`GetUserStatus` 不下发运行时 `maxContextTokens`，界面与领域术语明确按 `Pre-Chat Context Estimate`（`Context Limit Override` 优先、内置基准值兜底）展示，不伪造运行时实测上限。
