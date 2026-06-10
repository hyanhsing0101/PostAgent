# PostAgent 运行说明

## 1. 环境要求

- Node.js
- pnpm
- DeepSeek API Key
- 一个可运行的后端接口项目

## 2. 启动 PostAgent

在 PostAgent 根目录运行：

```bash
pnpm install
pnpm dev:server
pnpm dev:web
```

前端地址：

```text
http://127.0.0.1:5173
```

后端地址：

```text
http://127.0.0.1:8787
```

## 3. 配置 AI Key

复制环境变量模板：

```bash
cp apps/server/.env.example apps/server/.env
```

填写：

```text
DEEPSEEK_API_KEY=你的 API Key
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-chat
```

修改 `.env` 后需要重启 `pnpm dev:server`。

## 4. 使用流程

1. 打开前端页面
2. 选择本地后端项目文件夹
3. 添加路由文件
4. 填写后端服务端口
5. 点击智能扫描
6. 在左侧查看接口列表
7. 在右侧手动填写参数并运行，或在中间对话区让 Agent 调用接口

## 5. 课程演示建议

推荐演示链路：

1. 展示 AI 扫描 `routes.go`
2. 展示识别出的 `/api/register` 和 `/api/login`
3. 对 Agent 说：“帮我注册一个组长账号，账号密码你来定，然后你登录一下”
4. 展示注册成功、登录成功、JWT 被记住

