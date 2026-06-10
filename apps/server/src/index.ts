import cors from '@fastify/cors';
import Fastify from 'fastify';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';

import type {
  ActorProfile,
  ApiCallResult,
  ApiEndpoint,
  ApiParam,
  ApiRequestDraft,
  AuthMemorySnapshot,
  HttpMethod,
  ProjectConfig,
  ProjectScanResult,
  RouteFileCandidate,
  Scenario,
} from '@post-agent/shared';

type ScanJobStatus = 'running' | 'completed' | 'failed';
type AgentJobStatus = 'running' | 'completed' | 'failed';

interface ScanJobEvent {
  type: 'progress' | 'endpoint' | 'complete' | 'scan-error';
  data: unknown;
}

interface ScanJob {
  id: string;
  status: ScanJobStatus;
  project: ProjectConfig;
  routeFilePaths: string[];
  events: ScanJobEvent[];
  endpoints: ApiEndpoint[];
  routeFiles: RouteFileCandidate[];
  subscribers: Set<(event: ScanJobEvent) => void>;
}

interface AgentJobEvent {
  type: 'agent-message' | 'agent-progress' | 'agent-request' | 'agent-response' | 'agent-error' | 'agent-complete';
  data: unknown;
}

interface AgentJob {
  id: string;
  status: AgentJobStatus;
  userMessage: string;
  history: AgentMemoryMessage[];
  events: AgentJobEvent[];
  subscribers: Set<(event: AgentJobEvent) => void>;
}

interface AgentMemoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface AgentRequestPatch {
  pathParams?: Record<string, unknown>;
  query?: Record<string, unknown>;
  headers?: Record<string, unknown>;
  body?: unknown;
}

const server = Fastify({ logger: true });
const execFileAsync = promisify(execFile);

loadEnvFile(path.resolve(process.cwd(), 'apps/server/.env'));
loadEnvFile(path.resolve(process.cwd(), '.env'));

const deepSeekApiKey = process.env.DEEPSEEK_API_KEY;
const deepSeekBaseUrl = process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com';
const deepSeekModel = process.env.DEEPSEEK_MODEL ?? 'deepseek-chat';

await server.register(cors, {
  origin: true,
});

let project: ProjectConfig = {
  id: 'local-project',
  name: '',
  framework: 'generic',
  projectPath: '',
  baseUrl: '',
  defaultHeaders: {
    'Content-Type': 'application/json',
  },
};

let endpoints: ApiEndpoint[] = [];
let routeFiles: RouteFileCandidate[] = [];
let authMemory: AuthMemorySnapshot = {};
const scanJobs = new Map<string, ScanJob>();
const agentJobs = new Map<string, AgentJob>();
const agentMemory: AgentMemoryMessage[] = [];

const actors: ActorProfile[] = [];
const scenarios: Scenario[] = [];

server.get('/health', async () => ({
  status: 'ok',
  service: 'post-agent-server',
}));

server.get('/api/project', async () => project);

server.post('/api/project', async (request) => {
  const input = z
    .object({
      name: z.string().min(1).default('Local Project'),
      projectPath: z.string().min(1),
      baseUrl: z.string().url(),
      framework: z
        .enum(['generic', 'nestjs', 'express', 'gin', 'unknown'])
        .default('generic'),
      defaultHeaders: z.record(z.string()).default({ 'Content-Type': 'application/json' }),
    })
    .parse(request.body);

  project = {
    id: 'local-project',
    ...input,
  };

  return project;
});

server.get('/api/endpoints', async () => endpoints);

server.get('/api/route-files', async () => routeFiles);

server.get('/api/actors', async () => actors);

server.get('/api/scenarios', async () => scenarios);

server.get('/api/auth-memory', async () => authMemory);

server.post('/api/auth-memory/clear', async () => {
  authMemory = {};
  return authMemory;
});

server.post('/api/fs/pick-directory', async () => {
  const selectedPath = await pickDirectory();

  return {
    path: selectedPath,
  };
});

server.post('/api/fs/pick-route-files', async (request) => {
  const input = z
    .object({
      projectPath: z.string().optional(),
    })
    .parse(request.body ?? {});
  const selectedPaths = await pickRouteFiles(input.projectPath);

  return {
    paths: selectedPaths,
  };
});

server.post('/api/project/scan', async (request, reply): Promise<ProjectScanResult | { message: string }> => {
  const input = z
    .object({
      name: z.string().min(1).optional(),
      projectPath: z.string().min(1).optional(),
      baseUrl: z.string().url().optional(),
      framework: z
        .enum(['generic', 'nestjs', 'express', 'gin', 'unknown'])
        .optional(),
      defaultHeaders: z.record(z.string()).optional(),
      routeFilePaths: z.array(z.string().min(1)).default([]),
    })
    .parse(request.body ?? {});

  project = {
    ...project,
    ...input,
    id: project.id,
  };

  if (!project.projectPath || !project.baseUrl) {
    endpoints = [];
    routeFiles = [];
    return {
      project,
      endpoints,
      routeFiles,
      scannedAt: new Date().toISOString(),
    };
  }

  try {
    const result = await scanProject(project);
    endpoints = result.endpoints;
    routeFiles = result.routeFiles;
    return result;
  } catch (error) {
    endpoints = [];
    routeFiles = [];
    reply.code(400);
    return {
      message: error instanceof Error ? error.message : '扫描项目失败',
    };
  }
});

server.post('/api/project/ai-scan', async (request, reply): Promise<ProjectScanResult | { message: string }> => {
  const input = z
    .object({
      name: z.string().min(1).optional(),
      projectPath: z.string().min(1).optional(),
      baseUrl: z.string().url().optional(),
      framework: z
        .enum(['generic', 'nestjs', 'express', 'gin', 'unknown'])
        .optional(),
      defaultHeaders: z.record(z.string()).optional(),
      routeFilePaths: z.array(z.string().min(1)).default([]),
    })
    .parse(request.body ?? {});

  project = {
    ...project,
    ...input,
    id: project.id,
  };

  if (!project.projectPath || !project.baseUrl) {
    endpoints = [];
    routeFiles = [];
    return {
      project,
      endpoints,
      routeFiles,
      scannedAt: new Date().toISOString(),
    };
  }

  if (input.routeFilePaths.length === 0) {
    reply.code(400);
    return {
      message: '请先手动添加至少一个路由文件。',
    };
  }

  if (!deepSeekApiKey) {
    reply.code(400);
    return {
      message: '缺少 DEEPSEEK_API_KEY。请在启动后端前配置 DeepSeek API Key。',
    };
  }

  try {
    const manualFiles = await resolveManualRouteFiles(project, input.routeFilePaths);
    const draftEndpoints: ApiEndpoint[] = [];
    for (const file of manualFiles) {
      draftEndpoints.push(...(await scanEndpointsWithAi(project, [file])));
    }
    endpoints = await reviewEndpointsWithAi(project, dedupeEndpoints(draftEndpoints), manualFiles);
    endpoints = await enrichEndpointsWithAi(project, endpoints);
    routeFiles = [];

    return {
      project,
      endpoints,
      routeFiles: [],
      scannedAt: new Date().toISOString(),
    };
  } catch (error) {
    endpoints = [];
    routeFiles = [];
    reply.code(400);
    return {
      message: error instanceof Error ? error.message : '智能扫描项目失败',
    };
  }
});

server.post('/api/project/ai-scan/start', async (request, reply) => {
  const input = z
    .object({
      name: z.string().min(1).optional(),
      projectPath: z.string().min(1).optional(),
      baseUrl: z.string().url().optional(),
      framework: z
        .enum(['generic', 'nestjs', 'express', 'gin', 'unknown'])
        .optional(),
      defaultHeaders: z.record(z.string()).optional(),
      routeFilePaths: z.array(z.string().min(1)).default([]),
    })
    .parse(request.body ?? {});

  project = {
    ...project,
    ...input,
    id: project.id,
  };

  if (!project.projectPath || !project.baseUrl) {
    reply.code(400);
    return {
      message: '请先选择项目文件夹并配置服务端口。',
    };
  }

  if (input.routeFilePaths.length === 0) {
    reply.code(400);
    return {
      message: '请先手动添加至少一个路由文件。',
    };
  }

  if (!deepSeekApiKey) {
    reply.code(400);
    return {
      message: '缺少 DEEPSEEK_API_KEY。请在 apps/server/.env 中配置 DeepSeek API Key。',
    };
  }

  const job: ScanJob = {
    id: crypto.randomUUID(),
    status: 'running',
    project,
    routeFilePaths: input.routeFilePaths,
    events: [],
    endpoints: [],
    routeFiles: [],
    subscribers: new Set(),
  };
  scanJobs.set(job.id, job);

  void runAiScanJob(job);

  return {
    scanId: job.id,
  };
});

server.get('/api/project/ai-scan/:scanId/events', async (request, reply) => {
  const params = z
    .object({
      scanId: z.string(),
    })
    .parse(request.params);
  const job = scanJobs.get(params.scanId);

  if (!job) {
    reply.code(404);
    return {
      message: '扫描任务不存在。',
    };
  }

  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });

  const send = (event: ScanJobEvent) => {
    reply.raw.write(`event: ${event.type}\n`);
    reply.raw.write(`data: ${JSON.stringify(event.data)}\n\n`);
  };

  for (const event of job.events) {
    send(event);
  }

  if (job.status === 'completed' || job.status === 'failed') {
    reply.raw.end();
    return;
  }

  job.subscribers.add(send);
  request.raw.on('close', () => {
    job.subscribers.delete(send);
  });
});

server.post('/api/agent/chat/start', async (request, reply) => {
  const input = z
    .object({
      message: z.string().min(1),
      history: z
        .array(
          z.object({
            role: z.enum(['user', 'assistant']),
            content: z.string(),
          }),
        )
        .default([]),
    })
    .parse(request.body ?? {});

  if (!deepSeekApiKey) {
    reply.code(400);
    return {
      message: '缺少 DEEPSEEK_API_KEY。请在 apps/server/.env 中配置 DeepSeek API Key。',
    };
  }

  if (!project.baseUrl) {
    reply.code(400);
    return {
      message: '请先配置服务目标。',
    };
  }

  if (endpoints.length === 0) {
    reply.code(400);
    return {
      message: '请先完成接口智能扫描。',
    };
  }

  const job: AgentJob = {
    id: crypto.randomUUID(),
    status: 'running',
    userMessage: input.message,
    history: input.history.length > 0 ? input.history.slice(-16) : agentMemory.slice(-12),
    events: [],
    subscribers: new Set(),
  };
  rememberAgentMessage('user', input.message);
  agentJobs.set(job.id, job);

  void runAgentJob(job);

  return {
    agentJobId: job.id,
  };
});

server.get('/api/agent/chat/:agentJobId/events', async (request, reply) => {
  const params = z
    .object({
      agentJobId: z.string(),
    })
    .parse(request.params);
  const job = agentJobs.get(params.agentJobId);

  if (!job) {
    reply.code(404);
    return {
      message: 'Agent 任务不存在。',
    };
  }

  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });

  const send = (event: AgentJobEvent) => {
    reply.raw.write(`event: ${event.type}\n`);
    reply.raw.write(`data: ${JSON.stringify(event.data)}\n\n`);
  };

  for (const event of job.events) {
    send(event);
  }

  if (job.status === 'completed' || job.status === 'failed') {
    reply.raw.end();
    return;
  }

  job.subscribers.add(send);
  request.raw.on('close', () => {
    job.subscribers.delete(send);
  });
});

server.post('/api/request/run', async (request): Promise<ApiCallResult> => {
  const body = z
    .object({
      endpointId: z.string(),
      baseUrl: z.string().url(),
      pathParams: z.record(z.string()).default({}),
      query: z.record(z.string()).default({}),
      headers: z.record(z.string()).default({}),
      body: z.unknown().optional(),
    })
    .parse(request.body) satisfies ApiRequestDraft;

  const endpoint = endpoints.find((item) => item.id === body.endpointId);
  const startedAt = performance.now();

  if (!endpoint) {
    return {
      status: 404,
      statusText: 'Endpoint Not Found',
      durationMs: Math.round(performance.now() - startedAt),
      headers: {},
      body: { message: `Endpoint ${body.endpointId} was not found.` },
    };
  }

  return executeApiRequest(endpoint, body, startedAt);
});

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? '127.0.0.1';

await server.listen({ port, host });

async function scanProject(config: ProjectConfig): Promise<ProjectScanResult> {
  const files = await listSourceFiles(config.projectPath);
  const candidates: RouteFileCandidate[] = [];
  const foundEndpoints: ApiEndpoint[] = [];

  for (const filePath of files) {
    const content = await readFile(filePath, 'utf8');
    const relativePath = path.relative(config.projectPath, filePath);
    const score = scoreRouteFile(relativePath, content);

    if (score <= 0) {
      continue;
    }

    const extracted = extractEndpointsFromFile(config, filePath, relativePath, content);

    candidates.push({
      filePath,
      relativePath,
      score,
      reasons: explainRouteFileScore(relativePath, content),
      endpointCount: extracted.length,
    });
    foundEndpoints.push(...extracted);
  }

  return {
    project: config,
    endpoints: dedupeEndpoints(foundEndpoints),
    routeFiles: candidates.sort((a, b) => b.score - a.score || b.endpointCount - a.endpointCount),
    scannedAt: new Date().toISOString(),
  };
}

async function runAiScanJob(job: ScanJob) {
  try {
    pushScanEvent(job, 'progress', { message: '开始读取手动添加的路由文件...' });
    routeFiles = [];

    const manualFiles = await resolveManualRouteFiles(job.project, job.routeFilePaths);

    pushScanEvent(job, 'progress', {
      message: `已加载 ${manualFiles.length} 个路由文件，开始逐个交给 AI 分析。`,
    });

    if (manualFiles.length === 0) {
      job.status = 'completed';
      endpoints = [];
      pushScanEvent(job, 'complete', {
        message: '没有可供 AI 分析的路由文件。',
        endpoints: [],
      });
      closeScanJob(job);
      return;
    }

    for (const [index, candidate] of manualFiles.entries()) {
      pushScanEvent(job, 'progress', {
        message: `AI 正在分析 ${candidate.relativePath} (${index + 1}/${manualFiles.length})...`,
        filePath: candidate.relativePath,
      });

      const fileEndpoints = await scanEndpointsWithAi(job.project, [candidate]);
      const normalized = dedupeEndpoints([...job.endpoints, ...fileEndpoints]);
      const newEndpoints = normalized.filter(
        (endpoint) => !job.endpoints.some((item) => item.method === endpoint.method && item.path === endpoint.path),
      );
      job.endpoints = normalized;

      for (const endpoint of newEndpoints) {
        pushScanEvent(job, 'endpoint', { endpoint });
      }

      pushScanEvent(job, 'progress', {
        message: `${candidate.relativePath} 分析完成，新增 ${newEndpoints.length} 个接口。`,
        filePath: candidate.relativePath,
      });
    }

    pushScanEvent(job, 'progress', {
      message: `AI 正在审阅 ${job.endpoints.length} 个临时接口，去重并修正最终列表...`,
    });

    job.endpoints = await reviewEndpointsWithAi(job.project, job.endpoints, manualFiles);
    pushScanEvent(job, 'progress', {
      message: 'AI 正在定位 handler/DTO 上下文，补全接口作用和参数意义...',
    });
    job.endpoints = await enrichEndpointsWithAi(job.project, job.endpoints);
    endpoints = job.endpoints;
    job.status = 'completed';
    pushScanEvent(job, 'complete', {
      message: `AI 审阅完成，最终保留 ${job.endpoints.length} 个接口。`,
      endpoints: job.endpoints,
    });
    closeScanJob(job);
  } catch (error) {
    job.status = 'failed';
    endpoints = [];
    routeFiles = [];
    pushScanEvent(job, 'scan-error', {
      message: error instanceof Error ? error.message : '智能扫描失败。',
    });
    closeScanJob(job);
  }
}

function pushScanEvent(job: ScanJob, type: ScanJobEvent['type'], data: unknown) {
  const event: ScanJobEvent = { type, data };
  job.events.push(event);
  for (const subscriber of job.subscribers) {
    subscriber(event);
  }
}

function closeScanJob(job: ScanJob) {
  setTimeout(() => {
    for (const subscriber of job.subscribers) {
      subscriber({ type: 'progress', data: { message: '扫描任务已结束。' } });
    }
    job.subscribers.clear();
  }, 100);
}

async function runAgentJob(job: AgentJob) {
  try {
    const plan = await planApiCallWithAi(job.userMessage, job.history);

    if (!plan.shouldCall || !plan.endpointId) {
      job.status = 'completed';
      pushAgentEvent(job, 'agent-complete', { message: plan.message });
      rememberAgentMessage('assistant', plan.message);
      closeAgentJob(job);
      return;
    }

    const endpoint = endpoints.find((item) => item.id === plan.endpointId);
    if (!endpoint) {
      throw new Error('Agent 选择的接口不存在。');
    }

    let draft: ApiRequestDraft = {
      endpointId: endpoint.id,
      baseUrl: project.baseUrl,
      pathParams: normalizeStringRecord(plan.request?.pathParams),
      query: normalizeStringRecord(plan.request?.query),
      headers: {
        ...project.defaultHeaders,
        ...normalizeStringRecord(plan.request?.headers),
      },
      body: plan.request?.body,
    };
    draft = ensureGeneratedValuesAreUnique(draft, job.userMessage, job.history);

    const missingParams = findMissingRequiredParams(endpoint, draft);
    if (missingParams.length > 0) {
      const missingNames = missingParams.map((param) => param.name).join('、');
      job.status = 'completed';
      pushAgentEvent(job, 'agent-complete', {
        message: `可以，我还缺 ${missingNames}。你把这些值发我，我再调用。`,
      });
      rememberAgentMessage('assistant', `可以，我还缺 ${missingNames}。你把这些值发我，我再调用。`);
      closeAgentJob(job);
      return;
    }

    pushAgentEvent(job, 'agent-message', { message: plan.message });
    let result: ApiCallResult | undefined;

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      pushAgentEvent(job, 'agent-request', {
        message: attempt === 1 ? `调用 ${endpoint.method} ${endpoint.path}` : `换一组参数重试 ${endpoint.method} ${endpoint.path}`,
        endpoint,
        request: draft,
      });

      result = await executeApiRequest(endpoint, draft);
      pushAgentEvent(job, 'agent-response', {
        message: `接口返回 ${result.status} ${result.statusText}`,
        result,
      });

      if (result.status < 400 || attempt === 3) {
        break;
      }

      const repair = await repairFailedApiCallWithAi(job.userMessage, job.history, endpoint, draft, result);
      const fallbackDraft = createFallbackRetryDraft(draft, result);
      if (!repair.shouldRetry && !fallbackDraft) {
        break;
      }

      draft = repair.request
        ? mergeRequestDraft(draft, repair.request)
        : fallbackDraft ?? draft;

      const retryMissingParams = findMissingRequiredParams(endpoint, draft);
      if (retryMissingParams.length > 0) {
        break;
      }

      pushAgentEvent(job, 'agent-progress', {
        message: repair.message || '这次像是测试值冲突，我换一组参数再试。',
      });
    }

    if (!result) {
      throw new Error('接口没有返回结果。');
    }

    const analysis = await analyzeApiResponseWithAi(job.userMessage, endpoint, draft, result);
    job.status = 'completed';
    pushAgentEvent(job, 'agent-complete', { message: analysis });
    rememberAgentMessage('assistant', analysis);
    closeAgentJob(job);
  } catch (error) {
    job.status = 'failed';
    const message = error instanceof Error ? error.message : 'Agent 调用失败。';
    pushAgentEvent(job, 'agent-error', { message });
    rememberAgentMessage('assistant', message);
    closeAgentJob(job);
  }
}

function pushAgentEvent(job: AgentJob, type: AgentJobEvent['type'], data: unknown) {
  const event: AgentJobEvent = { type, data };
  job.events.push(event);
  for (const subscriber of job.subscribers) {
    subscriber(event);
  }
}

function closeAgentJob(job: AgentJob) {
  setTimeout(() => {
    job.subscribers.clear();
  }, 100);
}

function rememberAgentMessage(role: AgentMemoryMessage['role'], content: string) {
  agentMemory.push({ role, content });
  if (agentMemory.length > 40) {
    agentMemory.splice(0, agentMemory.length - 40);
  }
}

async function planApiCallWithAi(userMessage: string, history: AgentMemoryMessage[]): Promise<{
  shouldCall: boolean;
  endpointId?: string;
  message: string;
  request?: {
    pathParams?: Record<string, unknown>;
    query?: Record<string, unknown>;
    headers?: Record<string, unknown>;
    body?: unknown;
  };
}> {
  const response = await fetch(`${deepSeekBaseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${deepSeekApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: deepSeekModel,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            [
              '你是一个自然、简洁的 API 调试搭档。',
              '根据用户当前消息、最近对话上下文和接口列表判断下一步。',
              '语气像一个熟练同事，短句、直接、自然。避免“好的”“准备”“请更换”“获取 token”这类模板腔，除非确实必要。',
              '必须继承最近对话里的未完成任务。例如上一轮用户说“注册一个组长账号”，你问缺用户名密码；下一轮用户说“随便生成”，意思就是继续注册组长账号并由你生成测试用户名密码。',
              '如果用户明确说“随便生成”“你生成”“用测试值”，可以为 username、password、name、title 等必填参数生成合理测试值。',
              '生成 username/email/name 这类可能唯一的测试值时，必须带随机后缀，例如 leader_test_8f3a21，不要生成 leader3、leader_li、test 这种普通值。',
              '只有当必填 path/query/body/header 参数能从用户消息、接口示例或明确上下文中得到时，shouldCall 才能为 true。',
              '如果缺少必填参数，shouldCall=false，message 用口语化中文直接问用户要缺的值；不要说“准备调用”，不要生成空对象请求。',
              '如果用户让你自己生成测试数据，不要因为测试值冲突就让用户处理；后续会自动修正并重试。',
              '不要输出隐藏推理，只输出给用户看的判断摘要。',
              '只输出 JSON，不要输出 Markdown。',
            ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify({
            userMessage,
            recentConversation: history,
            baseUrl: project.baseUrl,
            authMemory: maskAuthMemory(authMemory),
            endpoints: endpoints.map(toAiEndpointShape),
            outputSchema: {
              shouldCall: true,
              endpointId: 'endpoint id',
              message:
                '自然简短地告诉用户下一步，例如“我生成一组测试账号，直接注册。”；如果缺参数，就直接问用户要哪些值。',
              missingParams: [{ name: 'username', in: 'body', reason: '注册接口必填' }],
              request: {
                pathParams: {},
                query: {},
                headers: {},
                body: {},
              },
            },
          }),
        },
      ],
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`DeepSeek 规划失败：${response.status} ${text}`);
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = payload.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('DeepSeek 没有返回 Agent 规划。');
  }

  return z
    .object({
      shouldCall: z.boolean().default(false),
      endpointId: z.string().optional(),
      message: z.string().default('我已经理解你的请求。'),
      missingParams: z
        .array(
          z.object({
            name: z.string(),
            in: z.string().optional(),
            reason: z.string().optional(),
          }),
        )
        .optional(),
      request: z
        .object({
          pathParams: z.record(z.unknown()).optional(),
          query: z.record(z.unknown()).optional(),
          headers: z.record(z.unknown()).optional(),
          body: z.unknown().optional(),
        })
        .optional(),
    })
    .parse(parseJsonObject(content));
}

async function analyzeApiResponseWithAi(
  userMessage: string,
  endpoint: ApiEndpoint,
  request: ApiRequestDraft,
  result: ApiCallResult,
): Promise<string> {
  const response = await fetch(`${deepSeekBaseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${deepSeekApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: deepSeekModel,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            [
              '你是 API 响应分析 Agent。',
              '用自然中文给结论，像熟练同事，不要模板腔。',
              '如果已经自动重试过仍失败，再说明失败原因和下一步；不要把 agent 自己能修的问题甩给用户。',
              '只输出 JSON。',
            ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify({
            userMessage,
            endpoint: toAiEndpointShape(endpoint),
            request,
            response: result,
            outputSchema: {
              message: '给用户看的简短分析结论',
            },
          }),
        },
      ],
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`DeepSeek 响应分析失败：${response.status} ${text}`);
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = payload.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('DeepSeek 没有返回响应分析。');
  }

  const parsed = z.object({ message: z.string() }).parse(parseJsonObject(content));
  return parsed.message;
}

async function repairFailedApiCallWithAi(
  userMessage: string,
  history: AgentMemoryMessage[],
  endpoint: ApiEndpoint,
  request: ApiRequestDraft,
  result: ApiCallResult,
): Promise<{
  shouldRetry: boolean;
  message?: string;
  request?: AgentRequestPatch;
}> {
  const response = await fetch(`${deepSeekBaseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${deepSeekApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: deepSeekModel,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: [
            '你是 API 调试 Agent 的失败修复器。',
            '如果失败原因是你生成的测试参数导致的，比如用户名已存在、名称重复、密码格式不符合、缺少可由你合理生成的字段，应当 shouldRetry=true，并给出新的请求参数。',
            '如果失败需要用户真实业务信息、权限、验证码、外部状态，才 shouldRetry=false。',
            '不要把可自动修复的问题甩给用户。输出 JSON，不要 Markdown。',
          ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify({
            userMessage,
            recentConversation: history,
            endpoint: toAiEndpointShape(endpoint),
            failedRequest: request,
            response: result,
            outputSchema: {
              shouldRetry: true,
              message: '给用户看的简短进度，比如“用户名撞了，我换一个再试。”',
              request: {
                pathParams: {},
                query: {},
                headers: {},
                body: {},
              },
            },
          }),
        },
      ],
    }),
  });

  if (!response.ok) {
    return { shouldRetry: false };
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = payload.choices?.[0]?.message?.content;
  if (!content) {
    return { shouldRetry: false };
  }

  return z
    .object({
      shouldRetry: z.boolean().default(false),
      message: z.string().optional(),
      request: z
        .object({
          pathParams: z.record(z.unknown()).optional(),
          query: z.record(z.unknown()).optional(),
          headers: z.record(z.unknown()).optional(),
          body: z.unknown().optional(),
        })
        .optional(),
    })
    .parse(parseJsonObject(content));
}

function mergeRequestDraft(draft: ApiRequestDraft, patch: AgentRequestPatch): ApiRequestDraft {
  return {
    ...draft,
    pathParams: {
      ...draft.pathParams,
      ...normalizeStringRecord(patch.pathParams),
    },
    query: {
      ...draft.query,
      ...normalizeStringRecord(patch.query),
    },
    headers: {
      ...draft.headers,
      ...normalizeStringRecord(patch.headers),
    },
    body: mergeBody(draft.body, patch.body),
  };
}

function mergeBody(currentBody: unknown, nextBody: unknown): unknown {
  if (nextBody === undefined) {
    return currentBody;
  }

  if (isRecord(currentBody) && isRecord(nextBody)) {
    return {
      ...currentBody,
      ...nextBody,
    };
  }

  return nextBody;
}

function ensureGeneratedValuesAreUnique(
  draft: ApiRequestDraft,
  userMessage: string,
  history: AgentMemoryMessage[],
): ApiRequestDraft {
  if (!shouldUseGeneratedTestValues(userMessage, history) || !isRecord(draft.body)) {
    return draft;
  }

  const body = { ...draft.body };
  const suffix = createShortId();
  let changed = false;

  for (const key of ['username', 'userName', 'name', 'email']) {
    const value = body[key];
    if (typeof value !== 'string' || !value.trim()) {
      continue;
    }

    if (hasStrongRandomSuffix(value)) {
      continue;
    }

    body[key] = appendUniqueSuffix(value, suffix, key === 'email');
    changed = true;
  }

  return changed ? { ...draft, body } : draft;
}

function shouldUseGeneratedTestValues(userMessage: string, history: AgentMemoryMessage[]): boolean {
  const joined = [userMessage, ...history.slice(-4).map((item) => item.content)].join('\n');
  return /(随便生成|你生成|自己生成|帮我生成|用测试|测试账号|测试数据)/.test(joined);
}

function hasStrongRandomSuffix(value: string): boolean {
  return /[_-][a-z0-9]{6,}$/i.test(value);
}

function appendUniqueSuffix(value: string, suffix: string, isEmail: boolean): string {
  if (!isEmail || !value.includes('@')) {
    return `${value.replace(/[_-]?[a-z0-9]{1,6}$/i, '')}_${suffix}`;
  }

  const [local, domain] = value.split('@');
  return `${local.replace(/[_-]?[a-z0-9]{1,6}$/i, '')}_${suffix}@${domain}`;
}

function createShortId(): string {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 8);
}

function createFallbackRetryDraft(draft: ApiRequestDraft, result: ApiCallResult): ApiRequestDraft | undefined {
  const responseText = JSON.stringify(result.body);
  if (!/(已存在|重复|exists|duplicate|taken)/i.test(responseText) || !isRecord(draft.body)) {
    return undefined;
  }

  const body = { ...draft.body };
  const suffix = createShortId();
  for (const key of ['username', 'userName', 'name', 'email']) {
    const value = body[key];
    if (typeof value !== 'string' || !value.trim()) {
      continue;
    }

    if (key === 'email' && value.includes('@')) {
      body[key] = appendUniqueSuffix(value, suffix, true);
    } else {
      body[key] = appendUniqueSuffix(value, suffix, false);
    }
    return {
      ...draft,
      body,
    };
  }

  return undefined;
}

function normalizeStringRecord(value: Record<string, unknown> | undefined): Record<string, string> {
  if (!value) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, item === undefined || item === null ? '' : String(item)]),
  );
}

function findMissingRequiredParams(endpoint: ApiEndpoint, request: ApiRequestDraft): ApiParam[] {
  return endpoint.params.filter((param) => {
    if (!param.required) {
      return false;
    }

    if (param.in === 'path') {
      return isEmptyValue(request.pathParams[param.name]);
    }

    if (param.in === 'query') {
      return isEmptyValue(request.query[param.name]);
    }

    if (param.in === 'header') {
      return isEmptyValue(request.headers[param.name]);
    }

    if (param.in === 'body') {
      if (isEmptyValue(request.body)) {
        return true;
      }

      if (!isRecord(request.body)) {
        return false;
      }

      return isEmptyValue(request.body[param.name]);
    }

    return false;
  });
}

function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null) {
    return true;
  }

  if (typeof value === 'string') {
    return value.trim() === '';
  }

  if (Array.isArray(value)) {
    return value.length === 0;
  }

  if (isRecord(value)) {
    return Object.keys(value).length === 0;
  }

  return false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function maskAuthMemory(memory: AuthMemorySnapshot) {
  return {
    hasToken: Boolean(memory.token),
    tokenSource: memory.tokenSource,
    updatedAt: memory.updatedAt,
  };
}

async function resolveManualRouteFiles(
  config: ProjectConfig,
  routeFilePaths: string[],
): Promise<RouteFileCandidate[]> {
  const uniquePaths = Array.from(new Set(routeFilePaths.map((item) => item.trim()).filter(Boolean)));
  const files: RouteFileCandidate[] = [];

  for (const item of uniquePaths) {
    const fullPath = path.isAbsolute(item) ? item : path.join(config.projectPath, item);
    const info = await stat(fullPath);

    if (!info.isFile()) {
      throw new Error(`${item} 不是文件`);
    }

    files.push({
      filePath: fullPath,
      relativePath: path.relative(config.projectPath, fullPath),
      score: 100,
      reasons: ['manual route file'],
      endpointCount: 0,
    });
  }

  return files;
}

async function scanEndpointsWithAi(
  config: ProjectConfig,
  candidates: RouteFileCandidate[],
): Promise<ApiEndpoint[]> {
  const topFiles = candidates
    .filter((candidate) => candidate.endpointCount > 0 || candidate.score >= 9)
    .slice(0, 8);

  const fileContexts = await Promise.all(
    topFiles.map(async (candidate) => {
      const content = await readFile(candidate.filePath, 'utf8');
      return {
        relativePath: candidate.relativePath,
        score: candidate.score,
        reasons: candidate.reasons,
        content: truncateForModel(content, 12000),
      };
    }),
  );

  const response = await fetch(`${deepSeekBaseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${deepSeekApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: deepSeekModel,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            '你是一个本地 API 项目接口扫描智能体。你需要从候选路由文件中识别真实后端接口，而不是前端调用。只输出 JSON，不要输出 Markdown。',
        },
        {
          role: 'user',
          content: JSON.stringify({
            task:
              '识别真实后端 API 接口。输出 endpoints 数组，每项包含 method,path,summary,sourceFile,line,handlerName,params,auth。handlerName 是该路由绑定的 handler/controller 函数或方法，例如 handlers.Login / UserController.login。params 每项包含 name,in,required,type,description。method 只能是 GET/POST/PUT/PATCH/DELETE。path 必须是完整路由路径，尽量合并 group/router/controller 前缀。',
            project: {
              name: config.name,
              framework: config.framework,
            },
            files: fileContexts,
            outputSchema: {
              endpoints: [
                {
                  method: 'POST',
                  path: '/api/login',
                  summary: '用户登录',
                  sourceFile: 'routes/routes.go',
                  line: 17,
                  handlerName: 'handlers.Login',
                  params: [
                    {
                      name: 'username',
                      in: 'body',
                      required: true,
                      type: 'string',
                      description: '用户名',
                    },
                  ],
                  auth: {
                    required: false,
                    strategy: '',
                    roles: [],
                  },
                },
              ],
            },
          }),
        },
      ],
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`DeepSeek 调用失败：${response.status} ${text}`);
  }

  const payload = (await response.json()) as {
    choices?: Array<{
      message?: {
        content?: string;
      };
    }>;
  };
  const content = payload.choices?.[0]?.message?.content;

  if (!content) {
    throw new Error('DeepSeek 没有返回扫描结果');
  }

  const parsed = parseJsonObject(content);
  const aiResult = z
    .object({
      endpoints: z
        .array(
          z.object({
            method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
            path: z.string().min(1),
            summary: z.string().optional(),
            sourceFile: z.string().optional(),
            line: z.number().optional(),
            handlerName: z.string().optional(),
            params: z
              .array(
                z.object({
                  name: z.string(),
                  in: z.enum(['path', 'query', 'body', 'header']),
                  required: z.boolean().default(false),
                  type: z.string().optional(),
                  description: z.string().optional(),
                }),
              )
              .default([]),
            auth: z
              .object({
                required: z.boolean().default(false),
                strategy: z.string().optional(),
                roles: z.array(z.string()).optional(),
              })
              .optional(),
          }),
        )
        .default([]),
    })
    .parse(parsed);

  return aiResult.endpoints.map((endpoint, index) => ({
    id: `ai-${endpoint.method}-${endpoint.path}-${index}`
      .replace(/[^A-Za-z0-9]+/g, '-')
      .toLowerCase(),
    projectId: config.id,
    method: endpoint.method,
    path: endpoint.path,
    summary: endpoint.summary ?? `AI 识别 ${endpoint.method} ${endpoint.path}`,
    source: {
      filePath: endpoint.sourceFile ?? 'unknown',
      line: endpoint.line,
      methodName: endpoint.handlerName,
    },
    params: endpoint.params,
    auth: endpoint.auth,
  }));
}

async function reviewEndpointsWithAi(
  config: ProjectConfig,
  draftEndpoints: ApiEndpoint[],
  files: RouteFileCandidate[],
): Promise<ApiEndpoint[]> {
  if (draftEndpoints.length === 0) {
    return [];
  }

  const response = await fetch(`${deepSeekBaseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${deepSeekApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: deepSeekModel,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            '你是 API 接口列表审阅智能体。你要去重、合并重复接口、修正路径前缀，只保留真实后端接口。只输出 JSON。',
        },
        {
          role: 'user',
          content: JSON.stringify({
            task:
              '审阅多个路由文件逐个扫描得到的临时接口列表。删除重复接口，合并相同 method+path 的信息，保留更准确的 source/summary/params/auth。不要新增没有依据的接口。',
            project: {
              name: config.name,
              framework: config.framework,
            },
            routeFiles: files.map((file) => file.relativePath),
            draftEndpoints: draftEndpoints.map(toAiEndpointShape),
            outputSchema: {
              endpoints: [
                {
                  method: 'POST',
                  path: '/api/login',
                  summary: '用户登录',
                  sourceFile: 'routes/routes.go',
                  line: 17,
                  handlerName: 'handlers.Login',
                  params: [],
                  auth: {
                    required: false,
                    strategy: '',
                    roles: [],
                  },
                },
              ],
            },
          }),
        },
      ],
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`DeepSeek 审阅失败：${response.status} ${text}`);
  }

  const payload = (await response.json()) as {
    choices?: Array<{
      message?: {
        content?: string;
      };
    }>;
  };
  const content = payload.choices?.[0]?.message?.content;

  if (!content) {
    throw new Error('DeepSeek 没有返回审阅结果');
  }

  const parsed = parseJsonObject(content);
  const reviewResult = z
    .object({
      endpoints: z
        .array(
          z.object({
            method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
            path: z.string().min(1),
            summary: z.string().optional(),
            sourceFile: z.string().optional(),
            line: z.number().optional(),
            handlerName: z.string().optional(),
            params: z
              .array(
                z.object({
                  name: z.string(),
                  in: z.enum(['path', 'query', 'body', 'header']),
                  required: z.boolean().default(false),
                  type: z.string().optional(),
                  description: z.string().optional(),
                }),
              )
              .default([]),
            auth: z
              .object({
                required: z.boolean().default(false),
                strategy: z.string().optional(),
                roles: z.array(z.string()).optional(),
              })
              .optional(),
          }),
        )
        .default([]),
    })
    .parse(parsed);

  return reviewResult.endpoints.map((endpoint, index) => ({
    id: `ai-reviewed-${endpoint.method}-${endpoint.path}-${index}`
      .replace(/[^A-Za-z0-9]+/g, '-')
      .toLowerCase(),
    projectId: config.id,
    method: endpoint.method,
    path: endpoint.path,
    summary: endpoint.summary ?? `AI 审阅 ${endpoint.method} ${endpoint.path}`,
    source: {
      filePath: endpoint.sourceFile ?? 'unknown',
      line: endpoint.line,
      methodName: endpoint.handlerName,
    },
    params: endpoint.params,
    auth: endpoint.auth,
  }));
}

async function enrichEndpointsWithAi(
  config: ProjectConfig,
  baseEndpoints: ApiEndpoint[],
): Promise<ApiEndpoint[]> {
  if (baseEndpoints.length === 0) {
    return [];
  }

  const contexts = await collectEndpointContexts(config, baseEndpoints);
  const response = await fetch(`${deepSeekBaseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${deepSeekApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: deepSeekModel,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            '你是 API 语义理解智能体。你要根据路由、handler、DTO/model 代码解释接口作用、每个参数意义、返回含义和调用建议。只输出 JSON。',
        },
        {
          role: 'user',
          content: JSON.stringify({
            task:
              '补全接口语义。必须保留 method/path。为每个接口补 summary、details.purpose、details.requestSummary、details.responseSummary、details.callTips、details.requestExample，并补全 params 的 description/type/example/required。不要编造无法从代码推断的业务事实，不确定就写“暂未从代码中确认”。',
            endpoints: baseEndpoints.map(toAiEndpointShape),
            contexts,
            outputSchema: {
              endpoints: [
                {
                  method: 'POST',
                  path: '/api/login',
                  summary: '用户登录并返回访问令牌',
                  params: [
                    {
                      name: 'username',
                      in: 'body',
                      required: true,
                      type: 'string',
                      description: '登录用户名',
                      example: 'alice',
                    },
                  ],
                  details: {
                    purpose: '校验用户名和密码，成功后返回 token 和用户信息。',
                    requestSummary: '请求体需要 username 和 password。',
                    responseSummary: '成功返回 token 和 user；失败返回错误信息。',
                    callTips: ['登录成功后把 token 放入 Authorization: Bearer <token>。'],
                    requestExample: {
                      username: 'alice',
                      password: '123456',
                    },
                  },
                },
              ],
            },
          }),
        },
      ],
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`DeepSeek 语义补全失败：${response.status} ${text}`);
  }

  const payload = (await response.json()) as {
    choices?: Array<{
      message?: {
        content?: string;
      };
    }>;
  };
  const content = payload.choices?.[0]?.message?.content;

  if (!content) {
    throw new Error('DeepSeek 没有返回语义补全结果');
  }

  const parsed = parseJsonObject(content);
  const enrichedResult = z
    .object({
      endpoints: z
        .array(
          z.object({
            method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
            path: z.string().min(1),
            summary: z.string().optional(),
            params: z
              .array(
                z.object({
                  name: z.string(),
                  in: z.enum(['path', 'query', 'body', 'header']),
                  required: z.boolean().default(false),
                  type: z.string().optional(),
                  description: z.string().optional(),
                  example: z.unknown().optional(),
                }),
              )
              .default([]),
            details: z
              .object({
                purpose: z.string().optional(),
                requestSummary: z.string().optional(),
                responseSummary: z.string().optional(),
                callTips: z.array(z.string()).optional(),
                requestExample: z.unknown().optional(),
              })
              .optional(),
          }),
        )
        .default([]),
    })
    .parse(parsed);

  return baseEndpoints.map((endpoint) => {
    const enriched = enrichedResult.endpoints.find(
      (item) => item.method === endpoint.method && item.path === endpoint.path,
    );

    if (!enriched) {
      return endpoint;
    }

    return {
      ...endpoint,
      summary: enriched.summary ?? endpoint.summary,
      params: enriched.params.length > 0 ? enriched.params : endpoint.params,
      details: enriched.details,
    };
  });
}

async function collectEndpointContexts(config: ProjectConfig, targetEndpoints: ApiEndpoint[]) {
  const files = await listSourceFiles(config.projectPath);
  const contexts: Array<{
    endpoint: string;
    handlerName?: string;
    snippets: Array<{ filePath: string; content: string }>;
  }> = [];

  for (const endpoint of targetEndpoints) {
    const handlerName = endpoint.source.methodName;
    const searchName = handlerName?.split('.').at(-1)?.trim();
    const snippets: Array<{ filePath: string; content: string }> = [];

    const sourceSnippet = await readSourceLocationSnippet(config, endpoint.source.filePath, endpoint.source.line);
    if (sourceSnippet) {
      snippets.push(sourceSnippet);
    }

    if (searchName) {
      for (const filePath of files) {
        if (snippets.length >= 4) {
          break;
        }

        const content = await readFile(filePath, 'utf8');
        const snippet = findHandlerSnippet(content, searchName);
        if (snippet) {
          snippets.push({
            filePath: path.relative(config.projectPath, filePath),
            content: snippet,
          });
        }
      }
    }

    if (snippets.length === 1 && searchName) {
      for (const filePath of files) {
        if (snippets.length >= 4) {
          break;
        }

        const content = await readFile(filePath, 'utf8');
        const looseSnippet = findLooseHandlerReferences(content, searchName);
        if (looseSnippet) {
          const relativePath = path.relative(config.projectPath, filePath);
          if (!snippets.some((snippet) => snippet.filePath === relativePath)) {
            snippets.push({
              filePath: relativePath,
              content: looseSnippet,
            });
          }
        }
      }
    }

    contexts.push({
      endpoint: `${endpoint.method} ${endpoint.path}`,
      handlerName,
      snippets,
    });
  }

  return contexts;
}

function toAiEndpointShape(endpoint: ApiEndpoint) {
  return {
    id: endpoint.id,
    method: endpoint.method,
    path: endpoint.path,
    summary: endpoint.summary,
    sourceFile: endpoint.source.filePath,
    line: endpoint.source.line,
    handlerName: endpoint.source.methodName,
    params: endpoint.params,
    auth: endpoint.auth,
    details: endpoint.details,
  };
}

async function readSourceLocationSnippet(
  config: ProjectConfig,
  sourceFile?: string,
  line?: number,
): Promise<{ filePath: string; content: string } | undefined> {
  if (!sourceFile || sourceFile === 'unknown') {
    return undefined;
  }

  const fullPath = path.isAbsolute(sourceFile)
    ? sourceFile
    : path.join(config.projectPath, sourceFile);

  try {
    const content = await readFile(fullPath, 'utf8');
    const lines = content.split(/\r?\n/);
    const lineIndex = Math.max(0, (line ?? 1) - 1);
    const start = Math.max(0, lineIndex - 30);
    const end = Math.min(lines.length, lineIndex + 80);

    return {
      filePath: path.relative(config.projectPath, fullPath),
      content: truncateForModel(lines.slice(start, end).join('\n'), 10000),
    };
  } catch {
    return undefined;
  }
}

function findHandlerSnippet(content: string, handlerName: string): string | undefined {
  const lines = content.split(/\r?\n/);
  const escaped = escapeRegExp(handlerName);
  const patterns = [
    new RegExp(`\\bfunc\\s+${escaped}\\s*\\(`),
    new RegExp(`\\bfunction\\s+${escaped}\\s*\\(`),
    new RegExp(`\\b${escaped}\\s*[:=]\\s*(?:async\\s*)?\\(`),
    new RegExp(`\\b${escaped}\\s*\\(`),
  ];
  const index = lines.findIndex((line) => patterns.some((pattern) => pattern.test(line)));

  if (index === -1) {
    return undefined;
  }

  const start = Math.max(0, index - 30);
  const end = Math.min(lines.length, index + 120);
  return truncateForModel(lines.slice(start, end).join('\n'), 10000);
}

function findLooseHandlerReferences(content: string, handlerName: string): string | undefined {
  const lines = content.split(/\r?\n/);
  const index = lines.findIndex((line) => line.includes(handlerName));

  if (index === -1) {
    return undefined;
  }

  const start = Math.max(0, index - 40);
  const end = Math.min(lines.length, index + 100);
  return truncateForModel(lines.slice(start, end).join('\n'), 10000);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function listSourceFiles(root: string): Promise<string[]> {
  const ignoredDirs = new Set([
    '.git',
    'node_modules',
    'dist',
    'build',
    'coverage',
    'vendor',
    '.next',
    '.nuxt',
    'target',
    '__pycache__',
  ]);
  const allowedExtensions = new Set([
    '.ts',
    '.tsx',
    '.js',
    '.jsx',
    '.mjs',
    '.cjs',
    '.go',
    '.py',
    '.java',
    '.kt',
    '.cs',
    '.php',
    '.rb',
  ]);
  const result: string[] = [];

  async function walk(dir: string, depth: number) {
    if (depth > 8) {
      return;
    }

    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        if (!ignoredDirs.has(entry.name)) {
          await walk(fullPath, depth + 1);
        }
        continue;
      }

      if (!entry.isFile() || !allowedExtensions.has(path.extname(entry.name))) {
        continue;
      }

      const info = await stat(fullPath);
      if (info.size <= 1024 * 1024) {
        result.push(fullPath);
      }
    }
  }

  await walk(root, 0);
  return result;
}

function scoreRouteFile(relativePath: string, content: string): number {
  let score = 0;
  const lowerPath = relativePath.toLowerCase();
  const lowerContent = content.toLowerCase();

  if (/(route|router|controller|handler|api)/.test(lowerPath)) {
    score += 3;
  }
  if (/\b(get|post|put|patch|delete)\s*\(/i.test(content)) {
    score += 3;
  }
  if (/@(get|post|put|patch|delete|controller|requestmapping|getmapping|postmapping|putmapping|patchmapping|deletemapping)\b/i.test(content)) {
    score += 3;
  }
  if (/\.(get|post|put|patch|delete)\s*\(/i.test(content)) {
    score += 4;
  }
  if (lowerContent.includes('/api')) {
    score += 2;
  }

  return score;
}

function explainRouteFileScore(relativePath: string, content: string): string[] {
  const reasons: string[] = [];
  const lowerPath = relativePath.toLowerCase();

  if (/(route|router|controller|handler|api)/.test(lowerPath)) {
    reasons.push('file name looks route-related');
  }
  if (/\b(get|post|put|patch|delete)\s*\(/i.test(content)) {
    reasons.push('contains HTTP method calls');
  }
  if (/@(get|post|put|patch|delete|controller|requestmapping|getmapping|postmapping|putmapping|patchmapping|deletemapping)\b/i.test(content)) {
    reasons.push('contains route decorators or annotations');
  }
  if (/\/api\b/i.test(content)) {
    reasons.push('mentions /api path');
  }

  return reasons;
}

function extractEndpointsFromFile(
  config: ProjectConfig,
  filePath: string,
  relativePath: string,
  content: string,
): ApiEndpoint[] {
  const endpointsFromFile: ApiEndpoint[] = [];
  const lines = content.split(/\r?\n/);
  const groupPrefixes = extractGroupPrefixes(content);
  const controllerBaseByLine = extractNestControllerBases(lines);

  lines.forEach((line, index) => {
    const lineNumber = index + 1;

    for (const endpoint of extractDotCallRoutes(config, relativePath, line, lineNumber, groupPrefixes)) {
      endpointsFromFile.push(endpoint);
    }

    for (const endpoint of extractDecoratorRoutes(
      config,
      relativePath,
      line,
      lineNumber,
      controllerBaseByLine,
    )) {
      endpointsFromFile.push(endpoint);
    }
  });

  return endpointsFromFile;
}

function extractGroupPrefixes(content: string): Map<string, string> {
  const prefixes = new Map<string, string>();
  const groupPattern = /(?:const|let|var)?\s*(\w+)\s*(?::=|=)\s*(\w+)\.Group\s*\(\s*["'`]([^"'`]*)["'`]\s*\)/g;
  let match: RegExpExecArray | null;

  while ((match = groupPattern.exec(content))) {
    const [, name, parent, segment] = match;
    const parentPrefix = prefixes.get(parent) ?? '';
    prefixes.set(name, joinApiPath(parentPrefix, segment));
  }

  return prefixes;
}

function extractNestControllerBases(lines: string[]): Map<number, string> {
  const bases = new Map<number, string>();
  let activeBase = '';

  lines.forEach((line, index) => {
    const controllerMatch = line.match(/@Controller\s*\(\s*["'`]([^"'`]*)["'`]\s*\)/);
    if (controllerMatch) {
      activeBase = controllerMatch[1] ?? '';
    }
    bases.set(index + 1, activeBase);
  });

  return bases;
}

function extractDotCallRoutes(
  config: ProjectConfig,
  relativePath: string,
  line: string,
  lineNumber: number,
  groupPrefixes: Map<string, string>,
): ApiEndpoint[] {
  const matches: ApiEndpoint[] = [];
  const dotCallPattern = /(\w+)\.(GET|POST|PUT|PATCH|DELETE|get|post|put|patch|delete)\s*\(\s*["'`]([^"'`]+)["'`]/g;
  let match: RegExpExecArray | null;

  while ((match = dotCallPattern.exec(line))) {
    const [, receiver, rawMethod, routePath] = match;
    const method = rawMethod.toUpperCase() as HttpMethod;
    const prefix = groupPrefixes.get(receiver) ?? '';
    const fullPath = joinApiPath(prefix, routePath);

    matches.push(createEndpoint(config, relativePath, lineNumber, method, fullPath));
  }

  return matches;
}

function extractDecoratorRoutes(
  config: ProjectConfig,
  relativePath: string,
  line: string,
  lineNumber: number,
  controllerBaseByLine: Map<number, string>,
): ApiEndpoint[] {
  const matches: ApiEndpoint[] = [];
  const decoratorPattern = /@(Get|Post|Put|Patch|Delete|GET|POST|PUT|PATCH|DELETE)\s*\(\s*["'`]([^"'`]*)["'`]\s*\)/g;
  const springPattern = /@(GetMapping|PostMapping|PutMapping|PatchMapping|DeleteMapping)\s*\(\s*(?:value\s*=\s*)?["'`]([^"'`]*)["'`]\s*\)/g;
  let match: RegExpExecArray | null;

  while ((match = decoratorPattern.exec(line))) {
    const method = normalizeDecoratorMethod(match[1]);
    const base = controllerBaseByLine.get(lineNumber) ?? '';
    matches.push(createEndpoint(config, relativePath, lineNumber, method, joinApiPath(base, match[2])));
  }

  while ((match = springPattern.exec(line))) {
    const method = normalizeSpringMethod(match[1]);
    matches.push(createEndpoint(config, relativePath, lineNumber, method, match[2]));
  }

  return matches;
}

function createEndpoint(
  config: ProjectConfig,
  relativePath: string,
  line: number,
  method: HttpMethod,
  routePath: string,
): ApiEndpoint {
  const params = Array.from(routePath.matchAll(/[:{]([A-Za-z_][\w-]*)}?/g)).map((match) => ({
    name: match[1],
    in: 'path' as const,
    required: true,
    type: 'string',
  }));

  return {
    id: `${method}-${routePath}-${relativePath}-${line}`.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase(),
    projectId: config.id,
    method,
    path: routePath,
    summary: `Detected ${method} ${routePath}`,
    source: {
      filePath: relativePath,
      line,
    },
    params,
    auth: routePath.startsWith('/api') ? { required: false } : undefined,
  };
}

function dedupeEndpoints(items: ApiEndpoint[]): ApiEndpoint[] {
  const seen = new Set<string>();
  const result: ApiEndpoint[] = [];

  for (const item of items) {
    const key = `${item.method} ${item.path} ${item.source.filePath}:${item.source.line}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push(item);
    }
  }

  return result;
}

function normalizeDecoratorMethod(value: string): HttpMethod {
  return value.toUpperCase() as HttpMethod;
}

function normalizeSpringMethod(value: string): HttpMethod {
  return value.replace('Mapping', '').toUpperCase() as HttpMethod;
}

function joinApiPath(...parts: Array<string | undefined>): string {
  const cleaned = parts
    .filter((part): part is string => Boolean(part))
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => part.replace(/^\/+|\/+$/g, ''));

  return `/${cleaned.join('/')}`.replace(/\/+/g, '/');
}

function buildRequestUrl(endpoint: ApiEndpoint, draft: ApiRequestDraft): string {
  let pathname = endpoint.path;

  for (const [name, value] of Object.entries(draft.pathParams)) {
    pathname = pathname.replace(`:${name}`, encodeURIComponent(value));
    pathname = pathname.replace(`{${name}}`, encodeURIComponent(value));
    pathname = pathname.replace(`\${${name}}`, encodeURIComponent(value));
  }

  const url = new URL(pathname, draft.baseUrl);
  for (const [name, value] of Object.entries(draft.query)) {
    url.searchParams.set(name, value);
  }

  return url.toString();
}

async function executeApiRequest(
  endpoint: ApiEndpoint,
  draft: ApiRequestDraft,
  startedAt = performance.now(),
): Promise<ApiCallResult> {
  const url = buildRequestUrl(endpoint, draft);
  const headers = applyAuthMemory(draft.headers);
  const response = await fetch(url, {
    method: endpoint.method,
    headers,
    body: shouldSendBody(endpoint.method) ? JSON.stringify(draft.body ?? {}) : undefined,
  });

  const text = await response.text();
  const responseHeaders = Object.fromEntries(response.headers.entries());
  const body = parseResponseBody(text, responseHeaders['content-type']);
  rememberAuthFromResponse(body);

  return {
    status: response.status,
    statusText: response.statusText,
    durationMs: Math.round(performance.now() - startedAt),
    headers: responseHeaders,
    body,
    authMemory,
  };
}

function applyAuthMemory(headers: Record<string, string>): Record<string, string> {
  if (!authMemory.token) {
    return headers;
  }

  const hasAuthorization = Object.keys(headers).some(
    (key) => key.toLowerCase() === 'authorization',
  );
  if (hasAuthorization) {
    return headers;
  }

  return {
    ...headers,
    Authorization: `Bearer ${authMemory.token}`,
  };
}

function rememberAuthFromResponse(body: unknown) {
  const token = findToken(body);
  if (!token) {
    return;
  }

  authMemory = {
    token,
    tokenSource: 'response.body',
    updatedAt: new Date().toISOString(),
  };
}

function findToken(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  const directKeys = ['token', 'access_token', 'accessToken', 'jwt', 'id_token'];
  for (const key of directKeys) {
    const item = record[key];
    if (typeof item === 'string' && item.length > 10) {
      return item;
    }
  }

  for (const item of Object.values(record)) {
    const nested = findToken(item);
    if (nested) {
      return nested;
    }
  }

  return undefined;
}

function shouldSendBody(method: HttpMethod): boolean {
  return method === 'POST' || method === 'PUT' || method === 'PATCH';
}

function parseResponseBody(text: string, contentType?: string): unknown {
  if (!text) {
    return null;
  }

  if (contentType?.includes('application/json')) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function truncateForModel(content: string, maxChars: number): string {
  if (content.length <= maxChars) {
    return content;
  }

  return `${content.slice(0, maxChars)}\n\n/* 文件内容已截断 */`;
}

function parseJsonObject(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) {
      throw new Error('DeepSeek 返回内容不是 JSON');
    }
    return JSON.parse(match[0]);
  }
}

async function pickDirectory(): Promise<string | null> {
  try {
    if (process.platform === 'darwin') {
      const { stdout } = await execFileAsync('osascript', [
        '-e',
        'POSIX path of (choose folder with prompt "选择后端项目文件夹")',
      ]);
      return stdout.trim() || null;
    }

    if (process.platform === 'win32') {
      const command = [
        'Add-Type -AssemblyName System.Windows.Forms;',
        '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog;',
        '$dialog.Description = "选择后端项目文件夹";',
        '$dialog.ShowNewFolderButton = $false;',
        'if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {',
        '  Write-Output $dialog.SelectedPath',
        '}',
      ].join(' ');
      const { stdout } = await execFileAsync('powershell.exe', [
        '-NoProfile',
        '-Command',
        command,
      ]);
      return stdout.trim() || null;
    }

    try {
      const { stdout } = await execFileAsync('zenity', [
        '--file-selection',
        '--directory',
        '--title=选择后端项目文件夹',
      ]);
      return stdout.trim() || null;
    } catch {
      const { stdout } = await execFileAsync('kdialog', ['--getexistingdirectory']);
      return stdout.trim() || null;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message.includes('User canceled') || message.includes('-128')) {
      return null;
    }
    throw error;
  }
}

async function pickRouteFiles(projectPath?: string): Promise<string[]> {
  try {
    if (process.platform === 'darwin') {
      const script = [
        'set selectedFiles to choose file with prompt "选择路由文件，可多选" with multiple selections allowed',
        'set output to ""',
        'repeat with selectedFile in selectedFiles',
        '  set output to output & POSIX path of selectedFile & linefeed',
        'end repeat',
        'return output',
      ].join('\n');
      const { stdout } = await execFileAsync('osascript', ['-e', script]);
      return stdout.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
    }

    if (process.platform === 'win32') {
      const command = [
        'Add-Type -AssemblyName System.Windows.Forms;',
        '$dialog = New-Object System.Windows.Forms.OpenFileDialog;',
        '$dialog.Title = "选择路由文件";',
        '$dialog.Multiselect = $true;',
        '$dialog.Filter = "Source files|*.ts;*.tsx;*.js;*.jsx;*.go;*.py;*.java;*.kt;*.cs;*.php;*.rb|All files|*.*";',
        'if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {',
        '  $dialog.FileNames | ForEach-Object { Write-Output $_ }',
        '}',
      ].join(' ');
      const { stdout } = await execFileAsync('powershell.exe', [
        '-NoProfile',
        '-Command',
        command,
      ]);
      return stdout.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
    }

    try {
      const { stdout } = await execFileAsync('zenity', [
        '--file-selection',
        '--multiple',
        '--separator=\n',
        '--title=选择路由文件',
        ...(projectPath ? [`--filename=${projectPath}/`] : []),
      ]);
      return stdout.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
    } catch {
      const { stdout } = await execFileAsync('kdialog', ['--multiple', '--getopenfilename']);
      return stdout.split(/\s+/).map((item) => item.trim()).filter(Boolean);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message.includes('User canceled') || message.includes('-128')) {
      return [];
    }
    throw error;
  }
}

function loadEnvFile(filePath: string) {
  if (!existsSync(filePath)) {
    return;
  }

  const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    const separatorIndex = trimmed.indexOf('=');
    if (separatorIndex === -1) {
      continue;
    }

    const key = trimmed.slice(0, separatorIndex).trim();
    const rawValue = trimmed.slice(separatorIndex + 1).trim();
    const value = rawValue.replace(/^["']|["']$/g, '');

    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}
