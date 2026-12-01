# Antigravity Token Lens

Antigravity Token Lens 是挂载于 Antigravity 辅助面板的实时上下文水位、吞吐率、缓存诊断与账号配额观测域。本词汇表定义该上下文中的核心领域术语，统一对话、设计文档与界面表达中的语义边界。

## Language

### 上下文与吞吐 (Context & Throughput)

**Host Effective Limit（宿主有效上下文上限）**:
Antigravity 宿主运行时实际为当前会话模型分配并执行检查点与压缩截断的上下文窗口上限（以 Token 计，例如当前 Gemini 4 系列为 `512,000`）。
_Avoid_: 模型原生上限、模型理论窗口、512KB

**Native Context Window（模型原生上下文窗口）**:
模型提供商在原生 API 层公开宣称的理论最大上下文容量（例如 Gemini 4 / 3.8 Flash 原生为 `1,048,576`，Claude 5.5 原生为 `1,000,000`），与宿主运行时配额可能不同。
_Avoid_: 实际可用上限、宿主窗口

**Context Limit Override（上下文上限覆盖）**:
用户在面板设置中针对特定会话或模型家族手动指定的上下文上限，优先级高于宿主上报值与内置参考值。
_Avoid_: 默认上限、硬编码上限

**Pre-Chat Context Estimate（预选预期上下文上限）**:
在空白新对话尚未创建轨迹、宿主尚未下发运行时 `Host Effective Limit` 前，依据当前输入框所选模型的 `Model Family Key` 按“用户 `Context Limit Override` 优先、内置基准参考值兜底”解析的预期上下文窗口上限。
_Avoid_: 运行时宿主有效上限、模型理论原生上限

**Model Alias（模型别名标识）**:
Antigravity 宿主内部在用户状态配置或轨迹元数据中使用的占位/枚举标识符（如 `MODEL_PLACEHOLDER_M525`、`MODEL_PLACEHOLDER_M532`）。
_Avoid_: 模型显示名、模型版本名

**Model Family Key（模型家族键）**:
剥离推理档位后缀（如 `High`、`Medium`、`Low`、`XHigh`）后的归一化模型家族标识（如 `gemini-4-hydrogen`、`gemini-4-neon`、`claude-sonnet-5.5`），用于跨档位复用参考上限与用户覆盖配置。
_Avoid_: 完整模型 ID、档位名称

**Token Unit（Token 计量与窗口单位 `K` / `M`）**:
上下文水位、吞吐率与用量统计底层统一采用十进制 Token 计数基准（与文件/缓存字节单位 `KB` / `KiB` / `MiB` 严格区分）；其中上下文水位、构成明细、预算与单轮瞬时载荷固定以行业规格单位 `K` / `M` 展示。
_Avoid_: KB、MB、512KB

**Display Unit System（统计展示单位制）**:
专用于会话累计消耗、缓存累计、周期用量账本及套餐积分上限等统计类数值的缩写呈现体系，分为中文大数单位制（`万` / `亿`）与国际十进制缩写制（`K` / `M` / `B`），不影响上下文窗口与单轮指标展示。
_Avoid_: 换算系数、全盘覆盖上下文单位

**Context Used（当前上下文占用）**:
会话在当前时刻权威采信的上下文窗口占用 Token 数；已完成轮优先采用 `Measured Prompt Input`，生成中空档期回退到 `Host Pre-flight Estimate`。
_Avoid_: 累计消耗（Total Tokens）、预估占用

**Measured Prompt Input（服务端实测输入）**:
单次模型请求完成后，由模型提供商账单返回的实际送入上下文窗口的提示词输入 Token 总量（非缓存输入、缓存读取与缓存写入之和，不含当轮模型输出）。
_Avoid_: 总消耗、含输出占用

**Host Pre-flight Estimate（宿主发包前预估）**:
Antigravity 宿主在向模型发起请求前，通过本地分词/启发式估算得出的上下文近似值及其构成明细总计，存在数千 Token 的自然误差。
_Avoid_: 实测占用、真实上下文

**Estimation Delta（预估偏差 `Δ`）**:
`Measured Prompt Input` 与 `Host Pre-flight Estimate` 之间的差值，用于向用户透明解释结构拆解明细总和与实测主水位之间的天然差异。
_Avoid_: 误差补正、缩放差额

**Customization Base（定制底座）**:
除基础系统提示与内置工具外，由 `Rules`、`Skills`、`Subagents`、`Plugins` 与 `MCP Tools` 共同构成的常驻上下文固定开销。
_Avoid_: 其他上下文、系统杂项

### 账户配额与速率限制 (Account Quota & Limits)

**Quota Group（配额组）**:
共享同一套用量限额池的模型集合（例如 `Gemini Models` 或 `Claude and GPT models`），组内任意模型的调用均扣减该组共用的配额桶。
_Avoid_: 模型分类、单模型限额

**Quota Bucket（配额桶）**:
配额组下按固定周期窗口统计剩余额度与重置时刻的独立计数单元（如 `5h` 短期平滑窗口与 `weekly` 周度个人配额窗口）。
_Avoid_: 额度进度条、用量卡片

**Remaining Fraction（剩余配额比例）**:
配额桶当前剩余可用额度占该周期总限额的小数比例（范围 `0` 至 `1`），用于高精度微消耗观测与速率推算。
_Avoid_: 剩余整数百分比、已用比例

**Reset Time（配额重置时刻）**:
当前配额桶周期结束并恢复满额的绝对 UTC 时间点，用于计算重置倒计时及判定周期内是否会提前耗尽。
_Avoid_: 冷却时间、剩余时长

**Quota Burn Rate（配额消耗速率）**:
单位时间内配额桶 `Remaining Fraction` 的净下降速度，基于连续在线采样窗口测算，用于评估账户级配额续航。
_Avoid_: 生成速率、tok/s

**Quota Depletion ETA（预计耗尽时刻）**:
按当前 `Quota Burn Rate` 推算配额桶归零的时间点；当其早于 `Reset Time` 时触发周期内撞墙预警。
_Avoid_: 预计剩余轮数

**Plan Credits（套餐积分）**:
用户订阅等级下按账户维度统计的可用 Prompt 与 Flow 积分余额，独立于模型组的周期性配额桶。
_Avoid_: 配额桶、Token 余额

**Account Profile（账号概览标识）**:
基于 `GetUserStatus` 经严格脱敏提取的本机界面只读账号摘要，包含显示名、自动掩码后的邮箱及订阅套餐等级；仅驻留内存供本机 UI 展示，绝不写入日志、持久账本、JSON 导出或外部告警通知。
_Avoid_: 个人隐私明细、明文凭据、认证令牌

### 全量周期统计 (Historical Usage Ledger)

**Usage Ledger（全量用量账本）**:
基于全部本地主会话与派生子代理轨迹逐轮归档并按本地自然日分摊的周期性（日 / 周 / 月 / 年 / 全部）Token 消耗统计账本。
_Avoid_: 单会话累计消耗、配额桶

**Time-Bucketed Usage（周期分桶用量）**:
按本机时区自然日、自然周（ISO Week）、自然月或自然年汇总的模型级 `Uncached Input`、`Cache Read` 与 `Output` 消耗统计。
_Avoid_: 滑窗配额、5h 限额

**All-Time Usage（全期累计用量）**:
跨 `Usage Ledger` 内全部已归档历史自然日的全量汇总统计，趋势柱状图随历史跨度自适应按活跃自然日、自然月或自然年聚合展示。
_Avoid_: 单年累计、配额桶总量

### 可用性巡检与告警 (Availability Watchdog & Alerting)

**Availability Watchdog（可用性巡检）**:
Sidecar 后台持续观测本机 Language Server 全局会话状态与账户配额的独立巡检机制，仅在发生需人工介入的阻塞故障时触发外发消息，与面板内常规上下文水位提醒严格隔离。
_Avoid_: 面板预警、系统通知

**Alert Channel（告警通知通道）**:
接收 `Availability Watchdog` 所发出阻塞告警的外部消息投递目标（如飞书、钉钉、企业微信或通用自定义 Webhook）。
_Avoid_: 桌面弹窗、推送方式

**Watchdog Incident（可用性事件）**:
由 `Availability Watchdog` 识别的需人工介入阻塞状态（涵盖终态失败、持续重试卡死、上游静默挂起、配额耗尽及 Language Server 失联），按故障指纹去重冷却并跟踪恢复闭环。
_Avoid_: 告警日志、错误提示

### 宿主内嵌视图 (Host Inline Views)

**Response Turn（响应回合）**:
用户发起一次输入请求后，Agent 经历一次或多次模型调用与工具执行、直至产出最终答复的完整交互轮次。
_Avoid_: 单次模型调用、整个会话

**Turn Receipt（回合回执）**:
紧贴单条已完成 `Response Turn` 回复左下角展示的只读历史账单与详情视图，记录该回合不可变的执行时间范围、耗时、吞吐率、Token 构成、缓存命中与当时上下文水位。
_Avoid_: 全局实时状态栏、历史配额余量、单步模型明细

**Inline Composer Status Bar（内嵌状态栏）**:
直接嵌入 Antigravity 主聊天输入框底部工具栏的紧凑型实时指标胶囊，与右侧辅助面板共享同一套 `Context Used`、`Host Effective Limit`、吞吐率、`Quota Group` 及 `Reset Time` 倒计时进度口径。
_Avoid_: 桌面悬浮窗、独立指标口径、客户端源码补丁

**New-Chat Overview Canvas（新对话概览看板）**:
在空白新对话主画布区域非破坏式替代宿主原生 Logo 与问候语、以贴合宿主纸感极简风格集中展示 `Account Profile`、全账户 `Quota Group` 矩阵、`Usage Ledger` 周期用量与当前预选模型上下文上限的只读内嵌概览视图。
_Avoid_: 原生欢迎页补丁、全功能设置控制台、硬删宿主节点

**Aux Pane Focus（辅助面板单向唤醒）**:
由内嵌视图发起的单向面板打开或切换至前台语义：未打开时触发新建打开、在后台标签页时切回前台、已在前台激活时隐藏打开入口且绝不反向关闭。
_Avoid_: 面板开关切换（Toggle）、误触发关闭按钮

**Compaction Draft Guard（压缩指令草稿守卫）**:
跨端预填 `/compact` 压缩命令的前置安全契约：仅当主输入框为空或已为 `/compact` 时就地填入并聚焦，存在其他未发送草稿时拒绝覆盖并转由剪贴板提示。
_Avoid_: 强行覆写草稿、静默自动发送
