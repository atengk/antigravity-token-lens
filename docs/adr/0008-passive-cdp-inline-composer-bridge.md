---
status: accepted
---

# 通过可选被动 CDP + 只读绑定与 Shadow DOM 实现输入框内嵌状态栏

目前 Token Lens 挂载于 Antigravity 右侧辅助面板，编码对话期间查看上下文水位与配额需要切出注意力；而直接修改客户端 `app.asar` 会在每次版本更新时失效并违背零客户端篡改定位。因此，Token Lens 采用**可选被动本机回环 CDP（Chrome DevTools Protocol）+ `Runtime.addBinding` 只读桥 + `Shadow DOM` 隔离**实现 `Inline Composer Status Bar`：基于 Node 原生 `node:http` 与 `node:net` 零依赖实现 RFC 6455 WebSocket 客户端，仅连接本机回环调试端口并严格筛选主聊天窗口页面注入，所有数据继续复用 `PanelService` 与 `ls-client` 既有缓存（配额固定 `force: false` 节流，绝不额外强刷 `RetrieveUserQuotaSummary`），未开启调试端口时自动静默降级为纯辅助面板模式。

## Considered Options

- **仅保留右侧辅助面板（放弃内嵌展示）**：无需任何启动前提，但无法在主聊天输入框旁即时感知 `tok/s`、缓存断崖、上下文高水位与 `Quota Bucket` 低余量预警。
- **修补宿主 `app.asar` 或静态资源注入**：不依赖 `--remote-debugging-port`，但属于客户端文件篡改，升级即失效且引入高风险维护成本。
- **引入 `ws` 等第三方依赖或后台定时强刷配额**：破坏插件零第三方 NPM 依赖（兼容 Node 20/22 开箱运行）约束，且绕过缓存强刷易触发风控。
- **可选被动回环 CDP + 只读桥 + Shadow DOM 隔离**：零第三方依赖、与客户端打包解耦；页面桥仅开放只读查询，通过多窗口 `cascadeId` 隔离与空白新对话按输入框选中模型匹配 `Quota Group` 保证准确性。

## Consequences

- 启用内嵌状态栏需宿主携带 `--remote-debugging-port` 启动且 Sidecar 已运行；若端口未开启或不可达，Sidecar 自动静默降级，原有辅助面板与 `Availability Watchdog` 不受任何影响。
- 页面注入脚本断连或超时后自动静默隐藏，绝不在聊天区域弹出错误横幅；偏好设置变更后立即同步通知已挂载页面重绘，且不通过页面桥暴露偏好写入或告警通道接口。
- 仓库脚本与启动引导统一收敛为 Git Bash / POSIX Shell 路线，移除 PowerShell（`.ps1`）脚本分支。
