# 架构

## 定位

`base-agent` 是本地单用户、目录驱动的多 Agent 平台。平台只有一套共享 runtime；Agent 目录提供身份、Instructions、Skill 与 Tool。用户和 API 显式选择 Agent，会话随后固定到该 `agentId`。

设计刻意保持静态和可见：不做 Agent handoff、不自动选择 Agent、不根据关键词路由，也不由 service 隐式生成“下一 Agent”动作。

## 目录发现

进程启动时，`src/agents/discovery.ts` 解析 Agent 根目录：

1. 开发环境使用仓库的 `agents/`；构建产物存在时，生产环境使用 `dist/agents/`。
2. `agents/shared/skills` 与 `agents/shared/tools` 先作为公共能力加载。
3. `agents/` 下除 `shared` 外的每个一级目录都视为一个 Agent，目录名即 `agentId`。
4. `AGENT.md` 的 YAML frontmatter 提供 `name`、`description`，非空正文成为 Instructions。
5. `skills/<name>/SKILL.md` 进入 Skill catalog；`tools/<name>/index.ts|js` 必须默认导出合法的 `AgentTool`。
6. 公共能力与 Agent 私有能力合并；Skill 或 Tool 重名、Tool definition/JSON Schema 非法时启动失败。

发现结果写入内存中的 `AgentRegistry`。运行中不热加载目录；修改 Agent 能力后重启进程。`starter` 是仓库唯一示例，新增 Agent 通过复制其目录完成，不需要改注册表代码。

## Runtime bundle

`AgentRuntimeRegistry` 按需为每个已发现的 `agentId` 创建并缓存独立 bundle：

```text
AgentRuntimeBundle
  CoreTurnLoop
  CoreSessionStore
  CoreThreadStore
  CoreProjectStore
  SessionEventStreamHub
  SessionRolloutWriter
  artifactRootDir
```

bundle 共享模型适配、`ToolRouter`、`SkillRegistry` 与 `AgentRegistry` 的实现，但持有独立的 session、thread index、project、event hub、rollout writer 和 artifact 根目录。进程关闭时会逐个关闭已加载 bundle 的 writer。

## 请求与数据流

```text
Workbench 或 API 请求 /agents/:agentId/...
  -> 校验 agentId 已被发现
  -> AgentRuntimeRegistry 取得该 Agent 的 bundle
  -> session 创建时绑定路径中的 agentId
  -> CoreTurnLoop 组合共享 Instructions + 当前 AGENT.md 正文
  -> SkillRegistry 提供 shared + 当前 Agent Skill
  -> ToolRegistry 提供 runtime Skill Tool + shared + 当前 Agent Tool
  -> 模型返回结构化 Tool call
  -> ToolRouter 校验 catalog、JSON Schema 与审批
  -> 当前 Agent 的 Tool handler 执行
  -> ToolResult 写入 history，并进入下一次模型采样
  -> 协议事件写入内存流、SSE 与 JSONL replay
  -> thread index 和 Workbench 投影结果
```

Tool definition 是模型 Tool 列表和 UI catalog 的共同来源。Skill 只作为可列出、可读取的上下文文档，不直接执行。Tool result 在模型继续采样前必须进入历史，因此审批、阻塞、失败和成功结果都可被回放。

## 隔离边界

HTTP 数据路由统一以 `/agents/:agentId` 开头。路径参数是唯一作用域来源；body 中重复提供的 `agentId` 只能与路径一致。未知 Agent、跨 Agent project、跨 Agent session 都在进入 turn 或读取数据前失败。

默认持久化布局为：

```text
.base-agent/agents/<agentId>/
  replay/sessions/
  thread-store/
  project-store/
  projects/
  artifacts/
```

`BASE_AGENT_STATE_DIR` 只改变状态根目录，不取消 `<agentId>` 分区。相同的 session ID 或项目名称可在不同 Agent 下同时存在，因为各 bundle 使用独立 store。Agent 私有 Tool 只能通过当前 bundle 和当前 `agentId` 分发；catalog 也只返回公共能力与当前 Agent 私有能力。

这套隔离是本地单用户数据分区，不是多租户安全沙箱。runtime 默认监听 `127.0.0.1`，没有内置账户系统；对外暴露时应由上层入口承担认证、TLS、限流与网络隔离。

## 模块边界

- `agents/<id>/`：只放 Agent 身份和私有能力，不改写 turn/session/runtime 控制流。
- `agents/shared/`：只放所有 Agent 都应看到的公共能力。
- `src/agents/`：发现、校验、注册表与 Agent 类型。
- `src/core/`：与具体 Agent 无关的 turn、session、history、rollout、project 和 artifact 机制。
- `src/tools/`、`src/skills/`：能力 catalog、读取、校验、审批和执行分发。
- `src/openai/`：模型协议适配，不决定使用哪个 Agent。
- `src/app-server/`：显式 scoped API 和每 Agent runtime bundle。
- `apps/workbench/`：投影 API、事件与 catalog，不声明额外能力或隐藏流程。

## 明确不做

- Agent 自动路由、handoff 或编排器代替用户选 Agent。
- 关键词触发的隐藏能力、未进入 catalog 的 Tool、service-owned next action。
- 运行中把已有 session 切换到另一个 Agent。
- Agent 目录覆盖或 fork 共享 runtime。
- 为未来领域预建抽象、能力占位或第二套 Tool/Skill 清单。
- 将本地单用户分区宣称为进程级、操作系统级或多租户安全隔离。
