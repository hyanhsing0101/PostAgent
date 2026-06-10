# Development Plan

## 1. Development Strategy

Build the product as a local TypeScript monorepo. The first milestone should prioritize a complete user loop over broad framework support:

> Configure project -> scan APIs -> explain endpoint -> build request -> call API -> analyze response.

The MVP should feel usable even if it supports only one backend framework at first.

## 2. Recommended Repository Structure

```txt
post-agent/
├─ apps/
│  ├─ web/                  # React frontend
│  └─ server/               # Local agent server
├─ packages/
│  ├─ shared/               # Shared types and constants
│  ├─ scanner/              # API source-code scanners
│  ├─ runner/               # HTTP request execution
│  ├─ agent-core/           # Agent orchestration
│  ├─ scenario-runner/      # Multi-actor flow execution
│  └─ storage/              # Database access layer
├─ docs/
│  ├─ product-requirements.md
│  ├─ development-plan.md
│  ├─ tech-stack.md
│  └─ code-style.md
├─ package.json
├─ pnpm-workspace.yaml
└─ tsconfig.base.json
```

## 3. Milestones

### Milestone 1: Project Foundation

Goal: establish the development environment.

Deliverables:

- pnpm workspace.
- TypeScript base config.
- React + Vite app.
- Fastify server app.
- Shared package.
- Local development scripts.
- Basic health check endpoint.

Acceptance criteria:

- `pnpm install` succeeds.
- `pnpm dev:web` starts the frontend.
- `pnpm dev:server` starts the local server.
- Frontend can call server health endpoint.

### Milestone 2: Project Configuration

Goal: allow users to register a backend project.

Deliverables:

- Project setup UI.
- Project config API.
- Store project path, framework, base URL, headers, and environment variables.
- Basic validation for project path and base URL.

Acceptance criteria:

- User can create and edit a local project config.
- Config persists after restart.
- UI shows the active project and base URL.

### Milestone 3: NestJS API Scanner

Goal: detect API endpoints from NestJS source files.

Deliverables:

- Scanner package using `ts-morph`.
- Detect `@Controller()`.
- Detect route decorators: `@Get`, `@Post`, `@Put`, `@Patch`, `@Delete`.
- Combine controller path and method path.
- Detect handler class, method name, file path, and source line.
- Detect simple parameter decorators: `@Body`, `@Query`, `@Param`, `@Headers`.

Acceptance criteria:

- Scanner returns structured endpoints from a sample NestJS project.
- Endpoint list includes method, path, source file, and handler method.
- API explorer displays scan results.

### Milestone 4: API Explorer

Goal: let users inspect discovered endpoints.

Deliverables:

- Endpoint list grouped by controller or path prefix.
- Search by method, path, summary, or handler name.
- Endpoint detail panel.
- Parameter display.
- Source file link metadata.

Acceptance criteria:

- User can scan a project and browse endpoints.
- Selecting an endpoint shows method, path, params, and source info.

### Milestone 5: Request Runner

Goal: execute API requests from the app.

Deliverables:

- Request draft model.
- Method, URL, headers, query, path params, and body editor.
- HTTP runner using `undici` or native fetch.
- Response display with status, duration, headers, and body.
- Recent call history.

Acceptance criteria:

- User can manually call a selected endpoint.
- App displays response details.
- Call history is saved locally.

### Milestone 6: Agent Search And Explanation

Goal: support natural-language endpoint lookup.

Deliverables:

- Agent chat UI.
- Endpoint search tool.
- Endpoint detail tool.
- Response explanation flow.
- LLM provider adapter.

Acceptance criteria:

- User can ask "find the login API".
- Agent returns matching endpoint and explanation.
- Agent can explain a completed API response.

### Milestone 7: Agent Request Drafting

Goal: let the agent prepare requests.

Deliverables:

- Request draft generation from endpoint metadata.
- Example values for simple parameter types.
- Missing parameter detection.
- User confirmation before execution.

Acceptance criteria:

- User can ask "test this API".
- Agent builds a request draft.
- User can review and execute it.

### Milestone 8: Basic Test Cases

Goal: generate simple endpoint test scenarios.

Deliverables:

- Test case model.
- Generate 3-5 basic cases per endpoint.
- Batch execution.
- Test result table.

Acceptance criteria:

- User can generate test cases for one endpoint.
- App executes them and shows pass/fail results.

### Milestone 9: Multi-Actor Scenario Runner

Goal: support business-flow tests involving multiple accounts and roles.

Deliverables:

- Actor profile model.
- Per-actor auth state, including token, cookies, and default headers.
- Scenario step model.
- Scenario variable store.
- Variable extraction from response body, headers, and cookies.
- Variable injection into path params, query params, headers, and body.
- Step-level assertions.
- Scenario execution report.

Example supported flow:

```txt
1. user logs in
2. user creates a task
3. scenario extracts taskId
4. admin logs in
5. admin approves taskId
6. user queries taskId
7. scenario asserts status is approved
```

Acceptance criteria:

- User can configure at least two actor profiles.
- App stores separate auth state for each actor.
- User can run a scenario where one actor creates a resource and another actor approves or modifies it.
- Scenario report shows each step, actor, request, response, extracted variables, and assertion result.

### Milestone 10: Agent Scenario Drafting

Goal: let the agent generate scenario drafts from natural language.

Deliverables:

- Agent tool for finding candidate endpoints for a business flow.
- Agent tool for creating scenario drafts.
- User review flow before execution.
- Missing actor, credential, and parameter detection.

Acceptance criteria:

- User can ask for a flow such as "normal user submits a task and admin approves it".
- Agent proposes a scenario with actors, endpoints, variables, and assertions.
- User can review the draft before running it.

## 4. Suggested Initial Build Order

1. Scaffold monorepo.
2. Build server health endpoint.
3. Build frontend shell layout.
4. Add project config persistence.
5. Implement scanner against a sample NestJS project.
6. Render API explorer.
7. Add request runner.
8. Add agent chat.
9. Add request drafting.
10. Add basic test generation.
11. Add multi-actor scenario runner.
12. Add agent-generated scenario drafts.

## 5. Key Risks

### Source-Code Parsing Complexity

Different projects define routes in different patterns. The MVP should explicitly support a small, documented subset of NestJS patterns first.

### Request Generation Accuracy

The agent may generate invalid request bodies if DTO parsing is incomplete. Early versions should present request drafts for user review before execution.

### Local Security

The app reads local source files and sends HTTP requests. It should clearly behave as a local developer tool and avoid unexpected network exposure.

### Authentication Context

Real API testing often depends on tokens, cookies, and user roles. MVP should support manual auth configuration before trying to fully automate auth flows.

### Multi-Actor Flow State

Scenario tests require strict separation between actors. A token or cookie from one actor must never leak into another actor's request context.

## 6. Testing Strategy

### Unit Tests

- Scanner parsing utilities.
- Path joining logic.
- Parameter extraction.
- Request draft generation.
- Scenario variable extraction and injection.
- Storage serialization.

### Integration Tests

- Scan sample NestJS project.
- Execute request against mock HTTP server.
- Run a two-actor scenario against mock HTTP server.
- Persist and reload project config.

### UI Tests

- Project setup flow.
- Endpoint scan and list rendering.
- Request execution display.
- Agent chat happy path with mocked model responses.
