# 项目开发规则

## 沟通与定位

- 默认使用中文沟通；用户明确指定其他语言时再切换。
- 本仓库是 `xjy264/base-agent`：本地单用户、目录式多 Agent 平台。
- 用户显式选择 Agent；平台不提供 handoff、自动路由、关键词分流或隐藏编排。
- `agents/starter/` 是仓库唯一示例。不要新增占位 Agent、示例 Skill 或未来能力脚手架。

## 模块边界

- `agents/<id>/AGENT.md`：Agent 名称、描述与 Instructions；目录名就是 `agentId`。
- `agents/<id>/skills/`、`agents/<id>/tools/`：Agent 私有能力。
- `agents/shared/`：所有 Agent 共同可见的能力；只在能力确实通用时使用。
- `src/agents/`：目录发现、校验、类型与注册表。
- `src/core/`：通用 turn、session、history、rollout、project、artifact；不得依赖具体 Agent。
- `src/tools/`、`src/skills/`：catalog、校验、审批、读取和执行分发。
- `src/openai/`：模型协议适配，不做 Agent 选择。
- `src/app-server/`：HTTP/SSE API 与按 Agent 创建的 runtime bundle。
- `apps/workbench/`：展示 Agent、会话、事件和 catalog，不定义服务端没有的能力。

Agent 目录不得修改、替换或复制 runtime 控制流。私有需求留在 `agents/<id>/`；只有对所有 Agent 都成立的机制才进入 `src/`。Skill 是上下文文档，不是可执行 workflow；Tool definition 是模型和 UI catalog 的唯一来源。

## 隔离与控制流

- 数据 API 必须以 `/agents/:agentId` 明确作用域；路径 `agentId` 是作用域来源。
- session 创建后固定绑定一个 Agent。不同 Agent 的 session、project、thread index、rollout、event 和生成文件必须使用独立存储分区。
- 在创建 turn、写 store 或打开 SSE 前校验 Agent 及资源归属；跨 Agent 访问应直接失败。
- body 若包含 `agentId`，必须与路径一致；不得使用默认值掩盖冲突。
- 模型只能看到当前 Agent 的公共与私有 Tool；Tool result 必须进入下一次模型采样。
- 不得添加隐藏关键词路由、`run_*_agent`、service-owned next action 或未注册 Tool。跨 Agent handoff 与自动编排不在本项目范围内。

## 开发流程

- 功能和修复按 TDD：先写最小失败测试，再写最小实现，最后在绿灯下重构。
- 修复根因而不是调用点症状；先追踪真实 discovery、API、runtime bundle 和 store 路径。
- TypeScript 保持 strict，边界输入使用现有 Zod/JSON Schema，避免 `any` 和未请求的抽象。
- 复用现有模块和依赖；删除优于新增，不为未来需求搭脚手架。
- 修改 API、Tool、Skill 或存储契约时，同步 README、架构文档、类型、测试和 Workbench 调用。
- 不要在 `agents/` 中新增与当前任务无关的 Skill 内容。

## 常用命令

```bash
npm install
npm run start:dev
npm run workbench:dev
npm run test -- --runInBand
npm run workbench:test
npm run typecheck
npm run workbench:typecheck
npm run lint
npm run format:check
npm run check:fast
npm run check
```

- Agent 私有文档或能力变更：至少运行定向测试、`npm run typecheck` 和 `npm run format:check`。
- discovery、runtime、API、store、构建或发布变更：运行完整 `npm run check`。
- UI 变更：运行 Workbench 测试、typecheck、build，并验证真实页面行为。
- 报告完成前给出实际命令结果；不要用代码阅读代替运行验证。

## Secret、安全与发布

- 真实 token、API key、cookie、内部地址和用户数据不得进入源码、测试、文档、日志或提交。
- `.env` 与 `.base-agent/` 只留本地；`.env.example` 只放空值或公开示例值。
- 默认监听 `127.0.0.1`。项目没有内置多用户认证；任何对外暴露都由上层入口负责认证、TLS、限流和网络隔离。
- 发布前运行 `npm run check`，确认 `npm run build` 已复制 Agent 文档与 Tool 到 `dist/agents/`，再用 `npm run start:prod` 做 smoke test。
- `dist/`、Workbench 构建物、sqlite、JSONL replay、生成文件和本机缓存不得作为源码提交。
- 除非用户明确要求，不提交、不推送、不发布；执行这些动作前再次检查变更范围和 secret 扫描结果。
