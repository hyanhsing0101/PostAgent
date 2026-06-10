# Code Style Guide

## 1. General Principles

- Use TypeScript everywhere.
- Prefer explicit domain types over loose objects.
- Keep modules small and focused.
- Use framework conventions instead of custom patterns when possible.
- Prefer readable code over clever abstractions.
- Add comments only when they clarify non-obvious behavior.

## 2. TypeScript

### Types

- Prefer `interface` for domain models.
- Prefer `type` for unions, mapped types, and primitives.
- Avoid `any`. Use `unknown` when the shape is not yet known.
- Validate external input with Zod before trusting it.
- Keep shared API contracts in `packages/shared`.

Example:

```ts
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ApiEndpoint {
  id: string;
  method: HttpMethod;
  path: string;
}
```

### Functions

- Use named functions for exported utilities.
- Use arrow functions for local callbacks.
- Keep function inputs explicit.
- Avoid boolean parameters when a named options object would be clearer.

Good:

```ts
export function scanProject(options: ScanProjectOptions): Promise<ApiEndpoint[]> {
  // ...
}
```

Avoid:

```ts
scanProject(path, true, false);
```

## 3. Naming

- Use `camelCase` for variables and functions.
- Use `PascalCase` for types, interfaces, classes, and React components.
- Use `SCREAMING_SNAKE_CASE` for constants that are truly global constants.
- Use descriptive names for agent tools, such as `searchEndpoints` and `createRequestDraft`.

## 4. File Naming

- React components: `ApiExplorer.tsx`
- Hooks: `useProjectConfig.ts`
- Utilities: `joinApiPath.ts`
- Server route files: `projects.route.ts`
- Scanner adapters: `nestjs.scanner.ts`
- Tests: `joinApiPath.test.ts`

## 5. Imports

- Prefer absolute workspace imports once configured.
- Group imports by external packages, workspace packages, then local files.
- Do not use deep imports across package internals unless the package explicitly exports them.

Example:

```ts
import { z } from 'zod';

import type { ApiEndpoint } from '@post-agent/shared';

import { joinApiPath } from './joinApiPath';
```

## 6. API Design

- Keep server endpoints boring and predictable.
- Validate request bodies with Zod.
- Return structured error objects.
- Keep response types shared between frontend and backend.

Suggested error shape:

```ts
export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}
```

## 7. Agent Behavior Rules

- The agent must prefer scanned endpoint metadata over guessing.
- The agent should show generated request drafts before executing them.
- The agent should ask for required missing parameters.
- The agent must mask secrets in logs and messages.
- The agent should keep explanations concise and actionable.
- The agent should include source file references when available.

## 8. Scanner Rules

- Scanner output must be normalized to shared domain types.
- Framework-specific details should stay inside scanner adapters.
- Path joining should be handled by a utility, not repeated string concatenation.
- Unsupported route patterns should be reported as warnings instead of silently failing.

## 9. Frontend Style

- Build a workbench UI, not a landing page.
- Use compact controls and clear hierarchy.
- Use icons from `lucide-react`.
- Keep cards for repeated items or modals only.
- Avoid nested cards.
- Avoid decorative gradients and purely ornamental visuals.
- Make JSON request and response bodies easy to scan.

## 10. Testing

- Use Vitest for unit and integration tests.
- Use Playwright for frontend workflow tests.
- Every scanner adapter should have fixture-based tests.
- Every request runner edge case should have tests.

Important test areas:

- Route path joining.
- Decorator parsing.
- Parameter extraction.
- Request draft generation.
- Secret masking.
- Response parsing.

## 11. Formatting

Use Prettier as the source of truth for formatting.

Suggested defaults:

```json
{
  "semi": true,
  "singleQuote": true,
  "trailingComma": "all",
  "printWidth": 100
}
```

## 12. Commit Style

Use concise, action-oriented commit messages:

```txt
feat: add nestjs endpoint scanner
fix: preserve query params in request runner
test: add scanner fixtures for controller paths
docs: add MVP product requirements
```

## 13. Documentation

- Product decisions belong in `docs/product-requirements.md`.
- Architecture and stack choices belong in `docs/tech-stack.md`.
- Execution milestones belong in `docs/development-plan.md`.
- Code conventions belong in `docs/code-style.md`.

Keep docs updated when major implementation decisions change.

