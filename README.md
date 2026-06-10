# PostAgent

基于大语言模型的本地 API 调试智能体。项目用于“大语言模型认识与应用”课程大作业，方向为“利用 LLM 生成代码，完成一项完整的项目开发工作”。

PostAgent 的目标是让 API 调试从“手动找接口、手动填参数、手动维护登录态”，变成“选择本地后端项目后，通过智能体扫描接口并对话调用接口”。

## 核心功能

- 选择本地后端项目文件夹和路由文件
- 使用 DeepSeek API 分析路由文件，识别接口路径、方法和用途
- 自动补全接口参数含义、鉴权要求、请求示例和响应说明
- 保留类似 Postman 的右侧手动调试面板
- 支持中间对话式 Agent 调用接口
- 自动识别并记忆 JWT，在后续请求中自动携带
- 支持连续上下文，例如“注册一个组长账号”后继续说“登录一下”

## 项目结构

```text
PostAgent/
├── apps/
│   ├── web/                 # React + Vite 前端
│   └── server/              # Fastify + TypeScript 后端
├── packages/
│   └── shared/              # 前后端共享类型
├── docs/                    # 产品文档、开发计划、技术栈、代码规范
├── deliverables/            # 课程提交与展示材料
│   ├── presentation/        # 最终展示 PPT
│   ├── screenshots/         # 展示截图
│   └── report/              # 课程报告预留目录
├── package.json
├── pnpm-workspace.yaml
└── tsconfig.base.json
```

## 快速启动

1. 安装依赖：

```bash
pnpm install
```

2. 配置 DeepSeek：

```bash
cp apps/server/.env.example apps/server/.env
```

然后在 `apps/server/.env` 中填写：

```text
DEEPSEEK_API_KEY=你的 API Key
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-chat
```

3. 启动后端：

```bash
pnpm dev:server
```

4. 启动前端：

```bash
pnpm dev:web
```

5. 打开：

```text
http://127.0.0.1:5173
```

## 演示项目

本次展示使用同目录下的 `TaskUs` 作为被测后端项目，服务地址：

```text
http://127.0.0.1:8080
```

PostAgent 本身不是为 TaskUs 写死的。用户可以选择任意本地后端项目，再手动添加路由文件交给 AI 分析。

## 课程展示材料

最终 PPT：

```text
deliverables/presentation/辛海源大语言模型课程展示.pptx
```

展示截图：

```text
deliverables/screenshots/
```

## 技术栈

- Frontend: React, Vite, TypeScript
- Backend: Fastify, TypeScript
- LLM: DeepSeek API
- Communication: HTTP, Server-Sent Events
- Workspace: pnpm monorepo

