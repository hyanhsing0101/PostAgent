import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

import type {
  ActorProfile,
  ApiCallResult,
  ApiEndpoint,
  ApiRequestDraft,
  AuthMemorySnapshot,
  ProjectConfig,
  RouteFileCandidate,
  Scenario,
} from '@post-agent/shared';

import './styles.css';

interface AppData {
  project?: ProjectConfig;
  endpoints: ApiEndpoint[];
  actors: ActorProfile[];
  scenarios: Scenario[];
  routeFiles: RouteFileCandidate[];
}

type TargetMode = 'local' | 'remote';
type ChatMessageKind = 'user' | 'agent' | 'progress' | 'request' | 'response' | 'error';

interface ChatMessage {
  id: string;
  kind: ChatMessageKind;
  text: string;
}

const methodOrder: Record<string, number> = {
  GET: 1,
  POST: 2,
  PUT: 3,
  PATCH: 4,
  DELETE: 5,
};

function App() {
  const [data, setData] = useState<AppData>({
    endpoints: [],
    actors: [],
    scenarios: [],
    routeFiles: [],
  });
  const [selectedEndpointId, setSelectedEndpointId] = useState<string>('');
  const [chatInput, setChatInput] = useState('扫描这个项目，找出它的接口文件');
  const [isScanning, setIsScanning] = useState(false);
  const [isAiScanning, setIsAiScanning] = useState(false);
  const [callResult, setCallResult] = useState<ApiCallResult | undefined>();
  const [authMemory, setAuthMemory] = useState<AuthMemorySnapshot>({});
  const [isRunning, setIsRunning] = useState(false);
  const [requestDraft, setRequestDraft] = useState<ApiRequestDraft | undefined>();
  const [bodyText, setBodyText] = useState('');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    {
      id: crypto.randomUUID(),
      kind: 'agent',
      text: '先完成接口智能扫描，然后你可以直接说“帮我调用登录接口”“用这个参数创建任务”。',
    },
  ]);
  const [isAgentRunning, setIsAgentRunning] = useState(false);
  const [leftWidth, setLeftWidth] = useState(320);
  const [rightWidth, setRightWidth] = useState(380);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    project: true,
    routeFiles: true,
    target: true,
    request: true,
    path: true,
    query: false,
    headers: false,
    params: true,
    ai: true,
    source: false,
    response: true,
  });
  const [projectForm, setProjectForm] = useState({
    name: '',
    projectPath: '',
    routeFilePaths: [] as string[],
    targetMode: 'local' as TargetMode,
    protocol: 'http',
    host: '127.0.0.1',
    port: '',
  });
  const [uiMessage, setUiMessage] = useState('请选择项目文件夹并配置端口。');

  useEffect(() => {
    async function loadData() {
      const [project, endpoints, actors, scenarios, routeFiles, nextAuthMemory] = await Promise.all([
        fetch('/api/project').then((res) => res.json() as Promise<ProjectConfig>),
        fetch('/api/endpoints').then((res) => res.json() as Promise<ApiEndpoint[]>),
        fetch('/api/actors').then((res) => res.json() as Promise<ActorProfile[]>),
        fetch('/api/scenarios').then((res) => res.json() as Promise<Scenario[]>),
        fetch('/api/route-files').then((res) => res.json() as Promise<RouteFileCandidate[]>),
        fetch('/api/auth-memory').then((res) => res.json() as Promise<AuthMemorySnapshot>),
      ]);

      setData({ project, endpoints, actors, scenarios, routeFiles });
      setAuthMemory(nextAuthMemory);
      setProjectForm({
        name: project.name,
        projectPath: project.projectPath,
        routeFilePaths: [],
        ...parseBaseUrl(project.baseUrl),
      });
      setSelectedEndpointId(endpoints[0]?.id ?? '');
    }

    void loadData();
  }, []);

  const selectedEndpoint = useMemo(
    () => data.endpoints.find((endpoint) => endpoint.id === selectedEndpointId),
    [data.endpoints, selectedEndpointId],
  );
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  function appendChat(kind: ChatMessageKind, text: string) {
    setChatMessages((current) => [...current, { id: crypto.randomUUID(), kind, text }]);
  }

  function updateProgressChat(text: string) {
    setChatMessages((current) => {
      const lastMessage = current.at(-1);
      if (lastMessage?.kind !== 'progress') {
        return [...current, { id: crypto.randomUUID(), kind: 'progress', text }];
      }

      return [
        ...current.slice(0, -1),
        {
          ...lastMessage,
          text,
        },
      ];
    });
  }

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: 'end' });
  }, [chatMessages]);

  useEffect(() => {
    if (!selectedEndpoint || !data.project) {
      setRequestDraft(undefined);
      setBodyText('');
      setCallResult(undefined);
      return;
    }

    const nextDraft = createInitialDraft(selectedEndpoint, data.project);
    setRequestDraft(nextDraft);
    setBodyText(nextDraft.body === undefined ? '' : JSON.stringify(nextDraft.body, null, 2));
    setCallResult(undefined);
  }, [selectedEndpoint, data.project]);

  const groupedEndpoints = useMemo(() => {
    return [...data.endpoints].sort((a, b) => {
      const pathCompare = a.path.localeCompare(b.path);
      return pathCompare === 0 ? methodOrder[a.method] - methodOrder[b.method] : pathCompare;
    });
  }, [data.endpoints]);

  const baseUrl = buildBaseUrl(projectForm);

  async function scanProject(mode: 'rule' | 'ai') {
    if (!projectForm.projectPath) {
      setUiMessage('请先选择一个项目文件夹。');
      return;
    }
    if (!projectForm.port) {
      setUiMessage('请先填写接口服务端口。');
      return;
    }
    if (projectForm.targetMode === 'remote' && !projectForm.host) {
      setUiMessage('远程服务需要填写主机地址。');
      return;
    }
    const routeFilePaths = projectForm.routeFilePaths;
    if (mode === 'ai' && routeFilePaths.length === 0) {
      setUiMessage('请先手动添加至少一个路由文件，一行一个。');
      return;
    }

    if (mode === 'ai') {
      setIsAiScanning(true);
      setUiMessage('智能体正在读取候选路由文件...');
    } else {
      setIsScanning(true);
      setUiMessage('正在扫描项目文件...');
    }
    try {
      if (mode === 'ai') {
        await startAiScan(baseUrl, routeFilePaths);
        return;
      }

      const result = await fetch('/api/project/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: projectForm.name || 'Local Project',
          projectPath: projectForm.projectPath,
          baseUrl,
          framework: 'generic',
          defaultHeaders: { 'Content-Type': 'application/json' },
        }),
      });

      if (!result.ok) {
        const errorBody = (await result.json().catch(() => undefined)) as
          | { message?: string }
          | undefined;
        setUiMessage(errorBody?.message ?? '扫描失败，请检查项目文件夹。');
        return;
      }

      const scanResult = (await result.json()) as {
        project: ProjectConfig;
        endpoints: ApiEndpoint[];
        routeFiles: RouteFileCandidate[];
      };
      setData((current) => ({
        ...current,
        project: scanResult.project,
        endpoints: scanResult.endpoints,
        routeFiles: scanResult.routeFiles,
      }));
      setSelectedEndpointId(scanResult.endpoints[0]?.id ?? '');
      setUiMessage(
        `扫描完成：发现 ${scanResult.endpoints.length} 个接口。`,
      );
    } finally {
      setIsScanning(false);
      setIsAiScanning(false);
    }
  }

  async function startAiScan(nextBaseUrl: string, routeFilePaths: string[]) {
    appendChat('progress', `开始扫描 ${routeFilePaths.length} 个路由文件。`);
    setData((current) => ({
      ...current,
      endpoints: [],
      routeFiles: [],
    }));
    setSelectedEndpointId('');

    const startResponse = await fetch('/api/project/ai-scan/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: projectForm.name || 'Local Project',
        projectPath: projectForm.projectPath,
        baseUrl: nextBaseUrl,
        framework: 'generic',
        defaultHeaders: { 'Content-Type': 'application/json' },
        routeFilePaths,
      }),
    });

    if (!startResponse.ok) {
      const errorBody = (await startResponse.json().catch(() => undefined)) as
        | { message?: string }
        | undefined;
      setUiMessage(errorBody?.message ?? '智能扫描启动失败。');
      appendChat('error', errorBody?.message ?? '智能扫描启动失败。');
      return;
    }

    const { scanId } = (await startResponse.json()) as { scanId: string };
    setUiMessage('智能扫描任务已启动，正在等待 AI 返回...');
    appendChat('progress', `扫描任务已创建：${scanId}`);

    await new Promise<void>((resolve) => {
      const events = new EventSource(`/api/project/ai-scan/${scanId}/events`);

      events.addEventListener('progress', (event) => {
        const payload = JSON.parse((event as MessageEvent).data) as { message?: string };
        if (payload.message) {
          setUiMessage(payload.message);
          appendChat('progress', payload.message);
        }
      });

      events.addEventListener('endpoint', (event) => {
        const payload = JSON.parse((event as MessageEvent).data) as { endpoint: ApiEndpoint };
        setData((current) => {
          const exists = current.endpoints.some(
            (endpoint) =>
              endpoint.method === payload.endpoint.method && endpoint.path === payload.endpoint.path,
          );
          const nextEndpoints = exists
            ? current.endpoints
            : [...current.endpoints, payload.endpoint];
          return {
            ...current,
            endpoints: nextEndpoints,
          };
        });
        setSelectedEndpointId((current) => current || payload.endpoint.id);
        appendChat('progress', `识别到接口：${payload.endpoint.method} ${payload.endpoint.path}`);
      });

      events.addEventListener('complete', (event) => {
        const payload = JSON.parse((event as MessageEvent).data) as {
          message?: string;
          endpoints?: ApiEndpoint[];
        };
        if (payload.endpoints) {
          setData((current) => ({
            ...current,
            project: {
              id: 'local-project',
              name: projectForm.name || 'Local Project',
              framework: 'generic',
              projectPath: projectForm.projectPath,
              baseUrl: nextBaseUrl,
              defaultHeaders: { 'Content-Type': 'application/json' },
            },
            endpoints: payload.endpoints ?? current.endpoints,
            routeFiles: [],
          }));
          setSelectedEndpointId(payload.endpoints[0]?.id ?? '');
        }
        setUiMessage(payload.message ?? '智能扫描完成。');
        appendChat('agent', payload.message ?? '智能扫描完成。');
        events.close();
        resolve();
      });

      events.addEventListener('scan-error', (event) => {
        const payload = JSON.parse((event as MessageEvent).data) as { message?: string };
        setUiMessage(payload.message ?? '智能扫描失败。');
        appendChat('error', payload.message ?? '智能扫描失败。');
        events.close();
        resolve();
      });

      events.onerror = () => {
        setUiMessage('扫描连接已断开。');
        appendChat('error', '扫描连接已断开。');
        events.close();
        resolve();
      };
    });
  }

  async function pickProjectFolder() {
    setUiMessage('正在打开系统文件夹选择窗口...');
    const result = await fetch('/api/fs/pick-directory', { method: 'POST' }).then(
      (res) => res.json() as Promise<{ path: string | null }>,
    );

    if (!result.path) {
      setUiMessage('未选择项目文件夹。');
      return;
    }

    const folderName = result.path.split('/').filter(Boolean).at(-1) ?? 'Local Project';
    setProjectForm((current) => ({
      ...current,
      name: current.name || folderName,
      projectPath: result.path ?? '',
    }));
    setUiMessage(`已选择项目文件夹：${result.path}`);
  }

  async function pickRouteFiles() {
    if (!projectForm.projectPath) {
      setUiMessage('请先选择项目文件夹，再添加路由文件。');
      return;
    }

    setUiMessage('正在打开系统文件选择窗口...');
    const result = await fetch('/api/fs/pick-route-files', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectPath: projectForm.projectPath }),
    }).then((res) => res.json() as Promise<{ paths: string[] }>);

    if (result.paths.length === 0) {
      setUiMessage('未选择路由文件。');
      return;
    }

    setProjectForm((current) => ({
      ...current,
      routeFilePaths: Array.from(new Set([...current.routeFilePaths, ...result.paths])),
    }));
    setUiMessage(`已添加 ${result.paths.length} 个路由文件。`);
  }

  function removeRouteFile(filePath: string) {
    setProjectForm((current) => ({
      ...current,
      routeFilePaths: current.routeFilePaths.filter((item) => item !== filePath),
    }));
  }

  async function clearAuthMemory() {
    const nextMemory = await fetch('/api/auth-memory/clear', { method: 'POST' }).then(
      (res) => res.json() as Promise<AuthMemorySnapshot>,
    );
    setAuthMemory(nextMemory);
  }

  async function runSelectedEndpoint() {
    if (!selectedEndpoint || !requestDraft) {
      return;
    }

    setIsRunning(true);
    setCallResult(undefined);
    try {
      const draft: ApiRequestDraft = {
        ...requestDraft,
        body: parseBodyText(bodyText),
      };

      const result = await fetch('/api/request/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      }).then((res) => res.json() as Promise<ApiCallResult>);

      setCallResult(result);
      if (result.authMemory) {
        setAuthMemory(result.authMemory);
      }
    } finally {
      setIsRunning(false);
    }
  }

  async function sendAgentMessage() {
    const message = chatInput.trim();
    if (!message || isAgentRunning) {
      return;
    }

    setChatInput('');
    setIsAgentRunning(true);
    const history = chatMessages
      .filter((item) => item.kind === 'user' || item.kind === 'agent')
      .slice(-12)
      .map((item) => ({
        role: item.kind === 'user' ? 'user' : 'assistant',
        content: item.text,
      }));
    appendChat('user', message);

    try {
      const startResponse = await fetch('/api/agent/chat/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, history }),
      });

      if (!startResponse.ok) {
        const errorBody = (await startResponse.json().catch(() => undefined)) as
          | { message?: string }
          | undefined;
        appendChat('error', errorBody?.message ?? 'Agent 启动失败。');
        return;
      }

      const { agentJobId } = (await startResponse.json()) as { agentJobId: string };
      await new Promise<void>((resolve) => {
        const events = new EventSource(`/api/agent/chat/${agentJobId}/events`);

        events.addEventListener('agent-progress', (event) => {
          const payload = JSON.parse((event as MessageEvent).data) as { message?: string };
          updateProgressChat(payload.message ?? '正在处理。');
        });

        events.addEventListener('agent-message', (event) => {
          const payload = JSON.parse((event as MessageEvent).data) as { message?: string };
          appendChat('agent', payload.message ?? '我会尝试处理这个请求。');
        });

        events.addEventListener('agent-request', (event) => {
          const payload = JSON.parse((event as MessageEvent).data) as {
            message?: string;
            endpoint?: ApiEndpoint;
            request?: ApiRequestDraft;
          };
          appendChat('request', payload.message ?? '调用接口。');
          if (payload.endpoint) {
            setSelectedEndpointId(payload.endpoint.id);
          }
          if (payload.request) {
            setRequestDraft(payload.request);
            setBodyText(
              payload.request.body === undefined ? '' : JSON.stringify(payload.request.body, null, 2),
            );
          }
        });

        events.addEventListener('agent-response', (event) => {
          const payload = JSON.parse((event as MessageEvent).data) as {
            message?: string;
            result?: ApiCallResult;
          };
          appendChat('response', payload.message ?? '接口已返回。');
          if (payload.result) {
            setCallResult(payload.result);
            if (payload.result.authMemory) {
              setAuthMemory(payload.result.authMemory);
            }
          }
        });

        events.addEventListener('agent-complete', (event) => {
          const payload = JSON.parse((event as MessageEvent).data) as { message?: string };
          appendChat('agent', payload.message ?? '处理完成。');
          events.close();
          resolve();
        });

        events.addEventListener('agent-error', (event) => {
          const payload = JSON.parse((event as MessageEvent).data) as { message?: string };
          appendChat('error', payload.message ?? 'Agent 调用失败。');
          events.close();
          resolve();
        });

        events.onerror = () => {
          appendChat('error', 'Agent 连接已断开。');
          events.close();
          resolve();
        };
      });
    } finally {
      setIsAgentRunning(false);
    }
  }

  function startResize(side: 'left' | 'right', event: React.PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const startX = event.clientX;
    const startLeftWidth = leftWidth;
    const startRightWidth = rightWidth;

    function handlePointerMove(moveEvent: PointerEvent) {
      if (side === 'left') {
        setLeftWidth(clamp(startLeftWidth + moveEvent.clientX - startX, 260, 520));
        return;
      }

      setRightWidth(clamp(startRightWidth - (moveEvent.clientX - startX), 300, 640));
    }

    function handlePointerUp() {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    }

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
  }

  const workspaceStyle = {
    gridTemplateColumns: `${leftWidth}px 6px minmax(360px, 1fr) 6px ${rightWidth}px`,
  };

  function toggleSection(id: string) {
    setOpenSections((current) => ({ ...current, [id]: !(current[id] ?? true) }));
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div>
          <strong>PostAgent</strong>
          <span>本地接口调试智能体</span>
        </div>
        <div className="project-chip">
          {data.project?.name || '未选择项目'} · {baseUrl || '未配置服务目标'} ·{' '}
          {authMemory.token ? '已记住 Token' : '未登录'}
        </div>
      </header>

      <section className="workspace" style={workspaceStyle}>
        <aside className="panel explorer">
          <div className="panel-title">
            <span>接口列表</span>
            <button disabled={isScanning || isAiScanning} onClick={() => scanProject('ai')} type="button">
              {isAiScanning ? '智能扫描中' : '智能扫描'}
            </button>
          </div>
          <div className="project-form">
            <CollapsibleSection
              id="project"
              isOpen={openSections.project}
              title="项目"
              onToggle={toggleSection}
            >
              <input
                placeholder="项目名称"
                value={projectForm.name}
                onChange={(event) =>
                  setProjectForm((current) => ({ ...current, name: event.target.value }))
                }
              />
              <button className="folder-button" onClick={pickProjectFolder} type="button">
                {projectForm.projectPath || '选择项目文件夹'}
              </button>
            </CollapsibleSection>

            <CollapsibleSection
              id="routeFiles"
              isOpen={openSections.routeFiles}
              title={`路由文件 ${projectForm.routeFilePaths.length}`}
              onToggle={toggleSection}
            >
              <button className="folder-button" onClick={pickRouteFiles} type="button">
                添加路由文件
              </button>
              <div className="route-file-list">
                {projectForm.routeFilePaths.length ? (
                  projectForm.routeFilePaths.map((filePath) => (
                    <div className="route-file-row" key={filePath}>
                      <span>{formatRouteFilePath(projectForm.projectPath, filePath)}</span>
                      <button onClick={() => removeRouteFile(filePath)} type="button">
                        删除
                      </button>
                    </div>
                  ))
                ) : (
                  <p>还没有添加路由文件。</p>
                )}
              </div>
            </CollapsibleSection>

            <CollapsibleSection
              id="target"
              isOpen={openSections.target}
              title="服务目标"
              onToggle={toggleSection}
            >
              <div className="target-row">
                <button
                  className={projectForm.targetMode === 'local' ? 'active-toggle' : ''}
                  onClick={() =>
                    setProjectForm((current) => ({
                      ...current,
                      targetMode: 'local',
                      host: '127.0.0.1',
                    }))
                  }
                  type="button"
                >
                  本地
                </button>
                <button
                  className={projectForm.targetMode === 'remote' ? 'active-toggle' : ''}
                  onClick={() =>
                    setProjectForm((current) => ({
                      ...current,
                      targetMode: 'remote',
                      host: current.host === '127.0.0.1' ? '' : current.host,
                    }))
                  }
                  type="button"
                >
                  远程
                </button>
              </div>
              {projectForm.targetMode === 'remote' ? (
                <input
                  placeholder="远程主机，例如 api.example.com"
                  value={projectForm.host}
                  onChange={(event) =>
                    setProjectForm((current) => ({ ...current, host: event.target.value }))
                  }
                />
              ) : null}
              <div className="target-row">
                <select
                  value={projectForm.protocol}
                  onChange={(event) =>
                    setProjectForm((current) => ({ ...current, protocol: event.target.value }))
                  }
                >
                  <option value="http">http</option>
                  <option value="https">https</option>
                </select>
                <input
                  inputMode="numeric"
                  placeholder="端口，例如 8080"
                  value={projectForm.port}
                  onChange={(event) =>
                    setProjectForm((current) => ({ ...current, port: event.target.value }))
                  }
                />
              </div>
            </CollapsibleSection>
            <div className="auth-memory-card">
              <span>{authMemory.token ? '已记住 JWT，会自动附加到请求头。' : '暂无 JWT 记忆。'}</span>
              {authMemory.token ? (
                <button onClick={clearAuthMemory} type="button">
                  清空
                </button>
              ) : null}
            </div>
          </div>
          <input className="search" placeholder="搜索接口" />
          <div className="scan-summary">
            <strong>{data.endpoints.length}</strong> 个接口
          </div>
          <p className="status-line">{uiMessage}</p>
          <div className="endpoint-list">
            {groupedEndpoints.map((endpoint) => (
              <button
                className={`endpoint-item ${endpoint.id === selectedEndpointId ? 'active' : ''}`}
                key={endpoint.id}
                onClick={() => setSelectedEndpointId(endpoint.id)}
                type="button"
              >
                <span className={`method method-${endpoint.method.toLowerCase()}`}>
                  {endpoint.method}
                </span>
                <span className="endpoint-path">{endpoint.path}</span>
                <small>{endpoint.summary}</small>
              </button>
            ))}
            {groupedEndpoints.length === 0 ? (
              <p className="empty">还没有接口。请先选择本地项目并扫描。</p>
            ) : null}
          </div>
        </aside>

        <div
          aria-label="调整左侧栏宽度"
          className="resize-handle"
          onPointerDown={(event) => startResize('left', event)}
          role="separator"
        />

        <section className="panel chat">
          <div className="panel-title">
            <span>智能体对话</span>
            <button disabled={isAgentRunning} onClick={sendAgentMessage} type="button">
              {isAgentRunning ? '处理中' : '发送'}
            </button>
          </div>

          <div className="chat-scroll">
            <div className="chat-message-list">
              {chatMessages.map((message) => (
                <div className={`chat-message ${message.kind}`} key={message.id}>
                  <strong>{formatChatRole(message.kind)}</strong>
                  <p>{message.text}</p>
                </div>
              ))}
              <div ref={chatEndRef} />
            </div>
          </div>

          <div className="composer">
            <input
              value={chatInput}
              onChange={(event) => setChatInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  void sendAgentMessage();
                }
              }}
            />
            <button disabled={isAgentRunning} onClick={sendAgentMessage} type="button">
              {isAgentRunning ? '处理中' : '发送'}
            </button>
          </div>
        </section>

        <div
          aria-label="调整右侧栏宽度"
          className="resize-handle"
          onPointerDown={(event) => startResize('right', event)}
          role="separator"
        />

        <aside className="panel inspector">
          <div className="panel-title">
            <span>调试详情</span>
            <button disabled={!selectedEndpoint || isRunning} onClick={runSelectedEndpoint} type="button">
              {isRunning ? '请求中' : '运行'}
            </button>
          </div>
          {selectedEndpoint && requestDraft ? (
            <EndpointInspector
              authMemory={authMemory}
              bodyText={bodyText}
              draft={requestDraft}
              endpoint={selectedEndpoint}
              openSections={openSections}
              onBodyTextChange={setBodyText}
              onDraftChange={setRequestDraft}
              onToggleSection={toggleSection}
              result={callResult}
            />
          ) : (
            <p className="empty">请选择一个接口查看详情。</p>
          )}
        </aside>
      </section>

    </main>
  );
}

function EndpointInspector({
  authMemory,
  bodyText,
  draft,
  endpoint,
  openSections,
  onBodyTextChange,
  onDraftChange,
  onToggleSection,
  result,
}: {
  authMemory: AuthMemorySnapshot;
  bodyText: string;
  draft: ApiRequestDraft;
  endpoint: ApiEndpoint;
  openSections: Record<string, boolean>;
  onBodyTextChange: (value: string) => void;
  onDraftChange: (value: ApiRequestDraft) => void;
  onToggleSection: (id: string) => void;
  result?: ApiCallResult;
}) {
  return (
    <div className="inspector-content">
      <div className="request-line">
        <span className={`method method-${endpoint.method.toLowerCase()}`}>{endpoint.method}</span>
        <strong>{endpoint.path}</strong>
      </div>
      <p>{endpoint.summary}</p>

      <CollapsibleSection
        id="request"
        isOpen={openSections.request}
        title="请求配置"
        onToggle={onToggleSection}
      >
        <label className="field-label">
          Base URL
          <input
            value={draft.baseUrl}
            onChange={(event) => onDraftChange({ ...draft, baseUrl: event.target.value })}
          />
        </label>
      </CollapsibleSection>

      <EditableKeyValueSection
        emptyText="没有路径参数。"
        isOpen={openSections.path}
        onChange={(pathParams) => onDraftChange({ ...draft, pathParams })}
        onToggle={onToggleSection}
        sectionId="path"
        title="路径参数"
        values={draft.pathParams}
      />

      <EditableKeyValueSection
        emptyText="没有查询参数。"
        isOpen={openSections.query}
        onChange={(query) => onDraftChange({ ...draft, query })}
        onToggle={onToggleSection}
        sectionId="query"
        title="查询参数"
        values={draft.query}
      />

      <EditableKeyValueSection
        emptyText={authMemory.token ? '没有手动请求头；会自动带上记忆中的 Authorization。' : '没有请求头。'}
        isOpen={openSections.headers}
        onChange={(headers) => onDraftChange({ ...draft, headers })}
        onToggle={onToggleSection}
        sectionId="headers"
        title="请求头"
        values={draft.headers}
      />

      {endpoint.details ? (
        <CollapsibleSection
          id="ai"
          isOpen={openSections.ai}
          title="AI 理解"
          onToggle={onToggleSection}
        >
          {endpoint.details.purpose ? <p>{endpoint.details.purpose}</p> : null}
          {endpoint.details.requestSummary ? (
            <p>
              <strong>请求：</strong>
              {endpoint.details.requestSummary}
            </p>
          ) : null}
          {endpoint.details.responseSummary ? (
            <p>
              <strong>响应：</strong>
              {endpoint.details.responseSummary}
            </p>
          ) : null}
          {endpoint.details.callTips?.length ? (
            <div className="tips-list">
              {endpoint.details.callTips.map((tip) => (
                <p key={tip}>• {tip}</p>
              ))}
            </div>
          ) : null}
        </CollapsibleSection>
      ) : null}

      <CollapsibleSection
        id="params"
        isOpen={openSections.params}
        title="参数与填值"
        onToggle={onToggleSection}
      >
        {endpoint.params.length ? (
          <UnifiedParamEditor
            bodyText={bodyText}
            draft={draft}
            endpoint={endpoint}
            onBodyTextChange={onBodyTextChange}
            onDraftChange={onDraftChange}
          />
        ) : (
          <p className="empty">暂未识别到参数。</p>
        )}
      </CollapsibleSection>

      {endpoint.params.some((param) => param.in === 'body') ? null : (
        <CollapsibleSection
          id="rawBody"
          isOpen={openSections.rawBody ?? true}
          title="请求体"
          onToggle={onToggleSection}
        >
          <textarea
            className="body-editor"
            placeholder="暂未识别请求体字段，可在这里填写 raw JSON"
            rows={5}
            value={bodyText}
            onChange={(event) => onBodyTextChange(event.target.value)}
          />
        </CollapsibleSection>
      )}

      <CollapsibleSection
        id="source"
        isOpen={openSections.source}
        title="来源文件"
        onToggle={onToggleSection}
      >
        <code>
          {endpoint.source.filePath}
          {endpoint.source.line ? `:${endpoint.source.line}` : ''}
        </code>
        {endpoint.source.methodName ? <p>Handler：{endpoint.source.methodName}</p> : null}
      </CollapsibleSection>

      {endpoint.details?.requestExample !== undefined ? (
        <CollapsibleSection
          id="example"
          isOpen={openSections.example ?? false}
          title="请求示例"
          onToggle={onToggleSection}
        >
          <code>{JSON.stringify(endpoint.details.requestExample, null, 2)}</code>
        </CollapsibleSection>
      ) : null}

      <CollapsibleSection
        id="auth"
        isOpen={openSections.auth ?? false}
        title="鉴权"
        onToggle={onToggleSection}
      >
        <p>{endpoint.auth?.required ? `${endpoint.auth.strategy} · ${endpoint.auth.roles?.join(', ')}` : '暂未识别'}</p>
      </CollapsibleSection>

      <CollapsibleSection
        id="response"
        isOpen={openSections.response}
        title="最近响应"
        onToggle={onToggleSection}
      >
        {result ? (
          <div>
            <div className="request-line">
              <strong>
                {result.status} {result.statusText}
              </strong>
              <small>{result.durationMs} ms</small>
            </div>
            <code>{JSON.stringify(result.body, null, 2)}</code>
          </div>
        ) : (
          <p className="empty">运行接口后会在这里显示真实响应。</p>
        )}
      </CollapsibleSection>
    </div>
  );
}

function UnifiedParamEditor({
  bodyText,
  draft,
  endpoint,
  onBodyTextChange,
  onDraftChange,
}: {
  bodyText: string;
  draft: ApiRequestDraft;
  endpoint: ApiEndpoint;
  onBodyTextChange: (value: string) => void;
  onDraftChange: (value: ApiRequestDraft) => void;
}) {
  const bodyValue = parseBodyObject(bodyText);

  function updateParam(param: ApiEndpoint['params'][number], value: string) {
    if (param.in === 'path') {
      onDraftChange({ ...draft, pathParams: { ...draft.pathParams, [param.name]: value } });
      return;
    }

    if (param.in === 'query') {
      onDraftChange({ ...draft, query: { ...draft.query, [param.name]: value } });
      return;
    }

    if (param.in === 'header') {
      onDraftChange({ ...draft, headers: { ...draft.headers, [param.name]: value } });
      return;
    }

    onBodyTextChange(
      JSON.stringify(
        {
          ...bodyValue,
          [param.name]: coerceBodyValue(value),
        },
        null,
        2,
      ),
    );
  }

  function getParamValue(param: ApiEndpoint['params'][number]) {
    if (param.in === 'path') {
      return draft.pathParams[param.name] ?? '';
    }
    if (param.in === 'query') {
      return draft.query[param.name] ?? '';
    }
    if (param.in === 'header') {
      return draft.headers[param.name] ?? '';
    }
    return stringifyInputValue(bodyValue[param.name]);
  }

  return (
    <div className="body-field-list">
      {endpoint.params.map((param) => (
        <label className="body-field-row" key={param.name}>
          <span>
            {param.name}
            {param.required ? <b>必填</b> : null}
            <em>{formatParamLocation(param.in)}</em>
          </span>
          <input
            placeholder={param.description || param.type || '请输入参数值'}
            value={getParamValue(param)}
            onChange={(event) => updateParam(param, event.target.value)}
          />
          <small>
            {param.type ?? '未知类型'}
            {param.description ? ` · ${param.description}` : ''}
          </small>
        </label>
      ))}
    </div>
  );
}

function parseBodyObject(value: string): Record<string, unknown> {
  if (!value.trim()) {
    return {};
  }

  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function stringifyInputValue(value: unknown) {
  if (value === undefined || value === null) {
    return '';
  }

  if (typeof value === 'string') {
    return value;
  }

  return String(value);
}

function coerceBodyValue(value: string): unknown {
  if (value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }
  if (value && !Number.isNaN(Number(value))) {
    return Number(value);
  }
  return value;
}

function EditableKeyValueSection({
  emptyText,
  isOpen,
  onChange,
  onToggle,
  sectionId,
  title,
  values,
}: {
  emptyText: string;
  isOpen: boolean;
  onChange: (values: Record<string, string>) => void;
  onToggle: (id: string) => void;
  sectionId: string;
  title: string;
  values: Record<string, string>;
}) {
  const entries = Object.entries(values);

  function updateKey(oldKey: string, nextKey: string) {
    const nextValues = { ...values };
    const oldValue = nextValues[oldKey] ?? '';
    delete nextValues[oldKey];
    if (nextKey) {
      nextValues[nextKey] = oldValue;
    }
    onChange(nextValues);
  }

  function updateValue(key: string, value: string) {
    onChange({ ...values, [key]: value });
  }

  function addRow() {
    let index = entries.length + 1;
    let key = `key${index}`;
    while (values[key] !== undefined) {
      index += 1;
      key = `key${index}`;
    }
    onChange({ ...values, [key]: '' });
  }

  function removeRow(key: string) {
    const nextValues = { ...values };
    delete nextValues[key];
    onChange(nextValues);
  }

  return (
    <CollapsibleSection id={sectionId} isOpen={isOpen} title={title} onToggle={onToggle}>
      <div className="section-action-row">
        <button onClick={addRow} type="button">
          添加
        </button>
      </div>
      {entries.length ? (
        <div className="kv-list">
          {entries.map(([key, value]) => (
            <div className="kv-row" key={key}>
              <input value={key} onChange={(event) => updateKey(key, event.target.value)} />
              <input value={value} onChange={(event) => updateValue(key, event.target.value)} />
              <button onClick={() => removeRow(key)} type="button">
                删除
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="empty">{emptyText}</p>
      )}
    </CollapsibleSection>
  );
}

function CollapsibleSection({
  children,
  id,
  isOpen,
  onToggle,
  title,
}: {
  children: React.ReactNode;
  id: string;
  isOpen: boolean;
  onToggle: (id: string) => void;
  title: string;
}) {
  return (
    <section className={`fold-section ${isOpen ? 'open' : ''}`}>
      <button className="fold-header" onClick={() => onToggle(id)} type="button">
        <span>{title}</span>
        <b>{isOpen ? '收起' : '展开'}</b>
      </button>
      {isOpen ? <div className="fold-content">{children}</div> : null}
    </section>
  );
}

function formatParamLocation(location: string) {
  const labels: Record<string, string> = {
    path: '路径参数',
    query: '查询参数',
    body: '请求体',
    header: '请求头',
  };
  return labels[location] ?? location;
}

function formatChatRole(kind: ChatMessageKind) {
  const labels: Record<ChatMessageKind, string> = {
    user: '你',
    agent: 'Agent',
    progress: '思考',
    request: '请求',
    response: '响应',
    error: '错误',
  };
  return labels[kind];
}

function buildBaseUrl(projectForm: {
  targetMode: TargetMode;
  protocol: string;
  host: string;
  port: string;
}) {
  const host = projectForm.targetMode === 'local' ? '127.0.0.1' : projectForm.host.trim();
  const port = projectForm.port.trim();

  if (!host || !port) {
    return '';
  }

  return `${projectForm.protocol}://${host}:${port}`;
}

function createInitialDraft(endpoint: ApiEndpoint, project: ProjectConfig): ApiRequestDraft {
  const pathParams = Object.fromEntries(
    endpoint.params
      .filter((param) => param.in === 'path')
      .map((param) => [param.name, String(param.example ?? '')]),
  );
  const query = Object.fromEntries(
    endpoint.params
      .filter((param) => param.in === 'query')
      .map((param) => [param.name, String(param.example ?? '')]),
  );
  const bodyParams = endpoint.params.filter((param) => param.in === 'body');
  const bodyFromParams =
    bodyParams.length > 0
      ? Object.fromEntries(bodyParams.map((param) => [param.name, param.example ?? '']))
      : undefined;

  return {
    endpointId: endpoint.id,
    baseUrl: project.baseUrl,
    pathParams,
    query,
    headers: project.defaultHeaders,
    body: endpoint.details?.requestExample ?? bodyFromParams,
  };
}

function parseBodyText(value: string): unknown {
  if (!value.trim()) {
    return undefined;
  }

  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function parseBaseUrl(baseUrl: string): {
  targetMode: TargetMode;
  protocol: string;
  host: string;
  port: string;
} {
  if (!baseUrl) {
    return {
      targetMode: 'local',
      protocol: 'http',
      host: '127.0.0.1',
      port: '',
    };
  }

  try {
    const url = new URL(baseUrl);
    const isLocal = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
    return {
      targetMode: isLocal ? 'local' : 'remote',
      protocol: url.protocol.replace(':', ''),
      host: url.hostname,
      port: url.port,
    };
  } catch {
    return {
      targetMode: 'local',
      protocol: 'http',
      host: '127.0.0.1',
      port: '',
    };
  }
}

function formatRouteFilePath(projectPath: string, filePath: string) {
  if (projectPath && filePath.startsWith(projectPath)) {
    return filePath.slice(projectPath.length).replace(/^\/+/, '');
  }

  return filePath;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
