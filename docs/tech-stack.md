# Technical Stack And Architecture

## 1. Stack Summary

Use TypeScript across the full project.

```txt
Frontend:        React + Vite + TypeScript
Backend:         Node.js + Fastify + TypeScript
Package Manager: pnpm
Monorepo:        pnpm workspaces
Parser:          ts-morph
HTTP Runner:     undici / native fetch
Storage:         SQLite
Validation:      Zod
Testing:         Vitest + Playwright
Formatting:      Prettier
Linting:         ESLint
UI:              Tailwind CSS + Radix UI or shadcn/ui
Icons:           lucide-react
```

## 2. Architecture

```txt
                 ┌───────────────────────────┐
                 │        Web Frontend        │
                 │ React + Vite + TypeScript  │
                 └─────────────┬─────────────┘
                               │ HTTP / SSE
                 ┌─────────────▼─────────────┐
                 │     Local Agent Server     │
                 │ Fastify + TypeScript       │
                 └──────┬────────┬───────────┘
                        │        │
        ┌───────────────▼───┐ ┌──▼────────────────┐
        │   Source Scanner   │ │    HTTP Runner     │
        │ ts-morph adapters  │ │ fetch / undici     │
        └───────────────┬───┘ └──┬────────────────┘
                        │        │
                 ┌──────▼────────▼──────┐
                 │     Local Storage     │
                 │ SQLite                │
                 └──────────┬───────────┘
                            │
                 ┌──────────▼───────────┐
                 │      Agent Core       │
                 │ tools + model adapter │
                 └──────────┬───────────┘
                            │
                 ┌──────────▼───────────┐
                 │   Scenario Runner     │
                 │ actors + flow state   │
                 └──────────────────────┘
```

## 3. Frontend

### Recommended Libraries

- `react`
- `vite`
- `typescript`
- `@tanstack/react-query`
- `zustand`
- `react-hook-form`
- `zod`
- `tailwindcss`
- `lucide-react`
- `@radix-ui/*` or `shadcn/ui`

### Frontend Responsibilities

- Project setup forms.
- API explorer.
- Agent chat UI.
- Request editor.
- Response inspector.
- Test results.
- Actor profile management.
- Scenario flow editor and report.
- User confirmation before agent-triggered request execution.

### Frontend Design Direction

The UI should feel like a serious developer workbench:

- Dense but readable layout.
- Three-panel interface.
- Clear method badges.
- Compact controls.
- Syntax-highlighted JSON.
- No marketing-style landing page.
- No oversized decorative hero sections.

## 4. Backend Server

### Recommended Libraries

- `fastify`
- `@fastify/cors`
- `zod`
- `tsx`
- `better-sqlite3` or `drizzle-orm` with SQLite
- `undici`

### Backend Responsibilities

- Manage local project configs.
- Trigger API scanning.
- Store scan results.
- Execute HTTP requests.
- Store request history.
- Execute multi-actor scenarios.
- Provide agent tools.
- Stream agent responses to frontend.

## 5. Source Scanner

Use `ts-morph` for the MVP.

Initial framework support:

- NestJS

Scanner responsibilities:

- Load TypeScript project files.
- Detect controller classes.
- Detect route decorators.
- Extract method and path.
- Extract handler metadata.
- Extract basic parameter decorators.
- Return normalized endpoint objects.

Future adapters:

- Express scanner.
- Fastify scanner.
- OpenAPI importer.
- Spring Boot scanner.

## 6. Agent Core

The agent should be tool-driven. It should not directly invent endpoint metadata when scanner data exists.

Initial tools:

```txt
searchEndpoints(query)
getEndpoint(endpointId)
createRequestDraft(endpointId, userInput)
executeRequest(requestDraft)
analyzeResponse(endpointId, requestId)
generateTestCases(endpointId)
createScenarioDraft(userInput)
runScenario(scenarioId)
```

The agent should:

- Use scanned API metadata as primary context.
- Ask for missing secrets or required parameters.
- Request user confirmation before sending generated requests.
- Explain actions in a concise task log.

## 7. Scenario Runner

The scenario runner executes multi-step business flows across multiple actors.

Responsibilities:

- Manage actor profiles.
- Maintain isolated auth state per actor.
- Execute scenario steps in order.
- Extract variables from responses.
- Inject variables into later requests.
- Run assertions.
- Produce scenario reports.

Example flow:

```txt
user.login -> user.createTask -> extract taskId -> admin.login -> admin.approveTask -> user.getTask
```

Auth state must be isolated. A token, cookie, or default header created for one actor must not be reused by another actor unless the scenario explicitly configures that behavior.

## 8. Storage

Use SQLite for local persistence.

Suggested tables:

- `projects`
- `environments`
- `endpoints`
- `endpoint_params`
- `request_history`
- `actor_profiles`
- `actor_auth_states`
- `scenarios`
- `scenario_steps`
- `scenario_runs`
- `scenario_step_runs`
- `test_cases`
- `test_runs`
- `agent_sessions`

SQLite is enough for local development and makes the product easy to run without external services.

## 9. Shared Types

Create shared TypeScript types in `packages/shared`.

Core models:

```ts
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ApiEndpoint {
  id: string;
  projectId: string;
  method: HttpMethod;
  path: string;
  summary?: string;
  source: ApiSourceLocation;
  params: ApiParam[];
  auth?: ApiAuthInfo;
}

export interface ApiSourceLocation {
  filePath: string;
  className?: string;
  methodName?: string;
  line?: number;
}

export interface ApiParam {
  name: string;
  in: 'path' | 'query' | 'body' | 'header';
  required: boolean;
  type?: string;
  description?: string;
  example?: unknown;
}

export interface ApiRequestDraft {
  endpointId: string;
  baseUrl: string;
  pathParams: Record<string, string>;
  query: Record<string, string>;
  headers: Record<string, string>;
  body?: unknown;
}

export interface ApiCallResult {
  status: number;
  statusText: string;
  durationMs: number;
  headers: Record<string, string>;
  body: unknown;
}

export interface ActorProfile {
  id: string;
  projectId: string;
  name: string;
  role?: string;
  credentials?: Record<string, string>;
  defaultHeaders?: Record<string, string>;
}

export interface ActorAuthState {
  actorId: string;
  token?: string;
  cookies?: Record<string, string>;
  headers?: Record<string, string>;
}

export interface Scenario {
  id: string;
  projectId: string;
  name: string;
  steps: ScenarioStep[];
}

export interface ScenarioStep {
  id: string;
  name: string;
  actorId: string;
  endpointId: string;
  request: ApiRequestDraft;
  extract?: ScenarioVariableExtraction[];
  assertions?: ScenarioAssertion[];
}

export interface ScenarioVariableExtraction {
  name: string;
  from: 'body' | 'headers' | 'cookies';
  path: string;
}

export interface ScenarioAssertion {
  target: 'status' | 'body' | 'headers';
  path?: string;
  operator: 'equals' | 'exists' | 'contains' | 'matches';
  expected?: unknown;
}
```

## 10. Security Principles

- Bind local server to `127.0.0.1` by default.
- Do not expose project files over public network.
- Do not send entire codebase to the model.
- Send only relevant snippets when needed.
- Mask tokens and secrets in UI logs.
- Require user confirmation before executing generated requests.
- Keep auth profiles local.
- Keep actor auth states isolated from each other.
