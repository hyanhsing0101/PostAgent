# PostAgent

PostAgent is a local LLM-powered API debugging agent. You pick a backend project, add its route files, and let the model scan endpoints. After that you can call APIs through chat or a Postman-style panel, and JWT tokens found in responses are remembered for later requests.

基于大语言模型的本地 API 调试智能体。选择一个本地后端项目并添加路由文件后，由模型扫描接口；随后既可以对话调用，也可以在右侧面板里手动发请求，登录返回的 JWT 会自动记住并带到后续请求中。

![PostAgent 工作台：智能体对话完成注册、登录并记住 Token](deliverables/screenshots/04-agent-dialog.png)

## 功能

- 选择本地后端项目文件夹，手动添加路由文件（支持系统文件选择框；Linux 需要安装 zenity 或 kdialog）
- 使用大模型分析路由文件，识别接口路径、方法、参数、鉴权要求和请求示例；扫描过程通过 SSE 推送进度
- 三栏工作台：左侧接口列表、中间智能体对话、右侧类似 Postman 的手动调试面板
- 对话式调用接口，并保留上下文，例如先说「注册一个组长账号」，再说「登录一下」
- 缺少必填参数时会先向你要值；调用失败时最多自动换参数重试 3 次，并解读响应
- 从响应体中识别 `token`、`access_token`、`accessToken`、`jwt`、`id_token` 等字段并记住，后续请求自动加上 `Authorization: Bearer ...`，也可以一键清空
- 被测服务可以是本机 `127.0.0.1`，也可以填远程主机，并选择 http/https 和端口

当前界面上的「智能扫描」需要你先手动指定路由文件，而不是自动扫遍整个仓库。项目配置和扫描结果保存在本地服务的内存里，重启后端后需要重新扫描。

## 快速开始

需要 Node.js 22+（后端启动命令使用 `--experimental-strip-types`）和 pnpm。`package.json` 指定的包管理器版本是 `pnpm@11.5.1`。

1. 安装依赖：

```bash
pnpm install
```

2. 配置模型服务：

```bash
cp apps/server/.env.example apps/server/.env
```

然后在 `apps/server/.env` 中填写：

```text
DEEPSEEK_API_KEY=你的 API Key
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-chat
```

3. 启动后端（默认监听 `127.0.0.1:8787`）：

```bash
pnpm dev:server
```

4. 另开一个终端启动前端（默认 `http://127.0.0.1:5173`，并把 `/api`、`/health` 代理到后端）：

```bash
pnpm dev:web
```

也可以在仓库根目录执行 `pnpm dev`，前后端会一起启动。修改 `.env` 后需要重启后端。

5. 打开 [http://127.0.0.1:5173](http://127.0.0.1:5173)，选择本地后端项目，添加路由文件，填写被测服务端口，点击「智能扫描」，然后在中间对话或右侧面板里调用接口。被测后端需要另行启动。

## 配置

| 变量 | 说明 | 默认值 |
| --- | --- | --- |
| `DEEPSEEK_API_KEY` | 模型 API 密钥，智能扫描和对话调用都需要 | 无，必须填写 |
| `DEEPSEEK_BASE_URL` | 模型服务地址 | `https://api.deepseek.com` |
| `DEEPSEEK_MODEL` | 模型名 | `deepseek-chat` |
| `HOST` | 本地 Agent 服务监听地址 | `127.0.0.1` |
| `PORT` | 本地 Agent 服务端口 | `8787` |

代码里所有模型请求都发往 `{DEEPSEEK_BASE_URL}/v1/chat/completions`，请求格式与 OpenAI Chat Completions 兼容，并带上 `response_format: { type: "json_object" }`。因此把上面三个 `DEEPSEEK_*` 变量改成其他兼容服务的地址、密钥和模型名，理论上也可以使用（例如 Groq、部分本地网关，或 xAI Grok API）。环境变量名和失败提示目前仍按 DeepSeek 来写，且目标服务需要支持 `json_object` 响应格式。这一点没有做过除 DeepSeek 以外的完整验证。

## 架构与技术栈

```text
浏览器  React + Vite  (:5173)
   │  HTTP / SSE（开发时由 Vite 代理）
   ▼
本地 Agent 服务  Fastify + TypeScript  (:8787)
   ├── 大模型    {BASE_URL}/v1/chat/completions
   └── 被测后端  用户配置的 baseUrl
```

- 前端：React 19、Vite 6、TypeScript、手写 CSS
- 后端：Fastify 5、TypeScript、Zod；HTTP 调用使用运行时自带的 `fetch`
- 通信：普通 HTTP 接口 + Server-Sent Events（智能扫描和对话）
- 仓库：pnpm workspace monorepo，共享类型在 `packages/shared`

服务端还带有一份基于正则的规则扫描（能识别一部分 Express/Gin 风格的 `.GET()` / `.Post()` 调用，以及 NestJS、Spring 的路由装饰器和注解），但当前界面只开放了大模型「智能扫描」。

## 项目结构

```text
PostAgent/
├── apps/
│   ├── web/                 # React + Vite 前端
│   └── server/              # Fastify + TypeScript 后端
├── packages/
│   └── shared/              # 前后端共享类型
├── docs/                    # 产品说明、开发计划、技术栈、代码规范
├── deliverables/
│   └── screenshots/         # 界面截图
├── package.json
├── pnpm-workspace.yaml
└── tsconfig.base.json
```

## 后续计划

- 支持更多模型服务（例如 xAI Grok API），并把提供方配置写得更通用，不再只使用 `DEEPSEEK_*` 变量名
- 增强路由解析，减少手动添加文件的步骤，覆盖更多后端框架
- 把项目配置和扫描结果持久化到本地，避免重启后丢失
- 补齐多角色场景测试（共享类型里已有相关定义，界面和执行流程尚未完成）

最初作为课程项目起步，现在按独立开源工具继续维护。
