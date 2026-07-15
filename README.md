# base-agent

`xjy264/base-agent` 是面向本地单用户的目录式多 Agent 平台。所有 Agent 共用同一套 ReAct runtime、模型适配、会话回放、审批和 Workbench；每个 Agent 的身份、Instructions、Skill 与 Tool 则放在自己的目录中，由启动时自动发现。

当前交互模型很直接：用户显式进入某个 Agent，API 路径携带 `agentId`，会话创建后固定属于该 Agent。平台没有 Agent handoff、自动路由或关键词分流；`starter` 是仓库中唯一的 Agent 示例。

## 目录

```text
agents/
  starter/                    唯一示例，可复制为新 Agent
    AGENT.md                  身份元数据与 Instructions
    skills/<name>/SKILL.md    Agent 私有 Skill
    tools/<name>/index.ts     Agent 私有 Tool
  shared/
    skills/<name>/SKILL.md    所有 Agent 可见的公共 Skill
    tools/<name>/index.ts     所有 Agent 可见的公共 Tool
src/agents/                   目录发现、校验与 Agent 注册表
src/core/                     turn、session、history、rollout、project 等共享 runtime
src/tools/                    Tool catalog、参数校验、审批与执行分发
src/skills/                   Skill catalog 与读取
src/openai/                   OpenAI-compatible Responses API 适配
src/app-server/               按 agentId 分区的 HTTP/SSE API
apps/workbench/               Agent 入口、会话和能力目录 UI
```

Agent 目录只声明能力，不复制或改写 runtime。只有对所有 Agent 都成立的需求才应进入 `src/`；只有确实公共的能力才应进入 `agents/shared/`。

## 本地启动

要求 Node.js 22.6+。

```bash
cp .env.example .env
npm install
npm run start:dev
```

另开终端启动 Workbench：

```bash
npm run workbench:dev
```

- Runtime API：`http://127.0.0.1:3000`
- Workbench：`http://127.0.0.1:5173`

`.env` 中至少配置可用的 `OPENAI_API_KEY`。`OPENAI_BASE_URL` 应指向 OpenAI-compatible `/v1` 服务；若省略 `/v1`，runtime 会自动补齐。默认仅监听本机回环地址；需要更换端口可设置 `PORT`，Workbench 连接其他 runtime 可设置 `BASE_AGENT_RUNTIME_TARGET`。

## 创建 Agent

复制 `starter`，再修改目录名和内容：

```bash
cp -R agents/starter agents/my-agent
```

目录名就是 `agentId`。`agents/my-agent/AGENT.md` 必须包含 YAML frontmatter，正文必须是非空 Instructions：

```md
---
name: My Agent
description: 用一句话说明这个 Agent 面向用户的职责。
---

你是 My Agent。遵循用户语言，按已注册能力完成并验证任务。
```

启动时会扫描 `agents/` 下除 `shared` 外的每个一级目录。缺少 `AGENT.md`、frontmatter 缺少 `name`/`description`、正文为空或能力重名都会使启动失败。新增 Agent 不需要编辑注册表代码。

## Skill 契约

Skill 路径固定为：

```text
agents/<agentId>/skills/<skill-name>/SKILL.md
agents/shared/skills/<skill-name>/SKILL.md
```

`<skill-name>` 目录名是 catalog 和 `read_agent_skill` 使用的精确名称。建议 `SKILL.md` 使用同名 frontmatter，并提供简短 `description`：

```md
---
name: summarize
description: 将长文本整理成可核验的摘要。
---

# Summarize

这里写给模型读取的操作说明。
```

Skill 是按需读取的上下文文档，不是可执行 workflow。runtime 自带 `list_agent_skills` 和 `read_agent_skill` 两个 Tool，负责列出和读取当前 Agent 可见的公共及私有 Skill。

## Tool 契约

Tool 路径固定为：

```text
agents/<agentId>/tools/<tool-name>/index.ts
agents/shared/tools/<tool-name>/index.ts
```

模块必须默认导出一个 `AgentTool`：

```ts
import type { AgentTool } from '../../../../src/agents/types';

const example: AgentTool = {
  definition: {
    name: 'example',
    description: '说明模型何时使用此工具。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { value: { type: 'string' } },
      required: ['value'],
    },
    inputMode: 'json',
    readOnly: true,
    requiredApprovals: [],
    supportsParallel: true,
  },
  execute: (call, context) => ({
    toolCallId: call.id,
    name: call.name,
    status: 'observed',
    success: true,
    content: String(call.arguments.value),
  }),
};

export default example;
```

`definition.inputSchema` 必须是有效 JSON Schema。`readOnly`、`requiredApprovals` 和 `supportsParallel` 共同决定审批与并行执行；`execute` 返回的 `ToolResult.status` 必须是 `observed`、`blocked`、`failed` 或 `approval_required`。Tool definition 同时供模型和 Workbench catalog 使用，不维护第二套 UI 清单。

同一个 Agent 的公共/私有 Skill 名或 Tool 名发生冲突时，发现阶段会直接报错。

## 公共能力

`agents/shared/skills/` 与 `agents/shared/tools/` 会合并到每个 Agent 的 catalog。这里适合真正跨 Agent 的通用能力；领域 Instructions 和专用能力应留在 `agents/<agentId>/`。`shared` 本身不是 Agent，不需要 `AGENT.md`。

## Scoped API

全局只提供运行状态和 Agent/模型目录：

- `GET /health`
- `GET /agents`
- `GET /models`

Agent 数据与操作都位于 `agents/:agentId` 下，主要入口包括：

- `GET /agents/:agentId/skills`
- `GET /agents/:agentId/tools`
- `GET|POST /agents/:agentId/projects`
- `GET /agents/:agentId/sessions`
- `GET /agents/:agentId/sessions/:id/events`
- `GET /agents/:agentId/sessions/:id/events/stream`
- `POST /agents/:agentId/turn`

最小 turn 请求：

```bash
curl -X POST http://127.0.0.1:3000/agents/starter/turn \
  -H 'content-type: application/json' \
  -d '{"message":"现在几点？"}'
```

可在 body 中传入 `sessionId` 继续会话。路径中的 `agentId` 是作用域来源；若 body 同时带有不同的 `agentId`，请求会被拒绝。项目、会话、回放、索引与事件都只通过所属 Agent 的 runtime bundle 访问。

## 存储

默认状态根目录是仓库下的 `.base-agent/`，可用 `BASE_AGENT_STATE_DIR` 覆盖。每个 Agent 的持久化数据位于：

```text
.base-agent/agents/<agentId>/
  replay/sessions/                 JSONL 会话回放
  thread-store/session-index.sqlite
  thread-store/thread-metadata.json
  project-store/projects.json
  projects/
  artifacts/                       Tool 生成的文件
```

不要把 `.env`、`.base-agent/` 或生成物提交到仓库，也不要在日志、示例或测试夹具中写入真实凭据。

## 构建与生产启动

```bash
npm run build
npm run workbench:build
npm run start:prod
```

`npm run build` 会先做 TypeScript 检查和 Nest 构建，再把 `agents/` 中的 `AGENT.md`、`SKILL.md` 及编译后的 Tool 模块复制到 `dist/agents/`。因此 `start:prod` 必须在完成构建后运行；生产进程会从 `dist/agents/` 做同样的目录发现。Workbench 静态产物输出到 `dist/workbench/`，需要由静态服务器或上层服务托管。

## 验证

```bash
npm run format:check
npm run check:fast
npm run check
```

- `check:fast`：runtime/workbench typecheck、全部测试和 lint。
- `check`：在 `check:fast` 基础上验证 runtime 构建、Workbench 构建和格式。

新增 Agent 后至少运行 `npm run check:fast`；修改发现、runtime、API、存储或构建逻辑时运行完整 `npm run check`。
