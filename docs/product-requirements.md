# API Debugging Agent Product Requirements

## 1. Product Vision

Build a local web-based API debugging agent for developers. The product connects to a backend codebase, understands API routes from source files, explains what each endpoint does, constructs requests, executes calls against a local backend service, and analyzes responses through an AI-assisted workflow.

The core promise:

> Let developers debug APIs through natural language, with source-code context.

This is not only an API client. It is an intelligent local development assistant that links code understanding, request execution, and debugging analysis.

## 2. Target Users

### Backend Developers

- Quickly discover and test newly written APIs.
- Avoid manually searching controller, router, DTO, and service files.
- Use natural language to construct and execute requests.
- Diagnose failing API calls with source-code context.

### Frontend Developers

- Understand available backend APIs without waiting for updated documentation.
- Generate usable request examples.
- Clarify required parameters, authentication, and response shapes.
- Debug integration issues faster.

### QA / Test Engineers

- Generate basic API test cases.
- Execute positive, negative, and boundary tests.
- Save and reuse API call history and test scenarios.

## 3. Product Positioning

The product should be positioned as:

> A local AI API debugger that reads backend code, understands endpoints, and helps developers test and troubleshoot APIs through natural language.

Compared with Postman or Apifox, the key difference is automatic source-code understanding. Users should not need to manually maintain API collections in the early workflow.

## 4. Core Use Cases

### 4.1 Connect A Local Backend Project

The user selects or enters a local backend project path and configures:

- Project name
- Framework type
- Base URL
- Default headers
- Authentication tokens
- Environment variables

### 4.2 Scan API Endpoints

The system scans backend files and extracts:

- HTTP method
- Route path
- Controller or router file
- Handler function
- Source line
- Path parameters
- Query parameters
- Body parameters
- Header parameters
- Authentication hints
- Related DTO/schema classes

### 4.3 Explain APIs

The user can ask:

- "What does the login API do?"
- "Which APIs are related to orders?"
- "What parameters does the create user API need?"
- "Which endpoints require admin permission?"

The agent should return:

- Matching endpoint
- Natural-language summary
- Request method and path
- Parameter explanation
- Example request
- Source file location

### 4.4 Execute API Calls

The user can say:

- "Test the login API."
- "Create a user with this email."
- "Query order 123."
- "Call this endpoint with admin token."

The agent should:

- Identify the intended endpoint.
- Build a request draft.
- Ask only when required information is missing.
- Execute the request.
- Show request and response details.
- Explain whether the response looks correct.

### 4.5 Generate Basic Tests

For a selected endpoint, the agent can generate and run tests such as:

- Valid request
- Missing required field
- Invalid parameter type
- Unauthorized request
- Not found resource
- Boundary values

The first version only needs lightweight assertions:

- Expected status code
- Required response fields
- Error code/message shape

### 4.6 Run Multi-Actor Scenario Tests

The product should support business-flow tests across multiple accounts and roles. This is a key differentiator from ordinary single-request API clients.

Example user request:

> Log in as a normal user, create a task, then log in as an admin, approve the task, and finally verify that the user can see the approved status.

The agent should turn this into a scenario flow:

1. Log in as `user`.
2. Save the user's auth token or cookies.
3. Create a task as `user`.
4. Extract `taskId` from the response.
5. Log in as `admin`.
6. Save the admin's auth token or cookies.
7. Approve `taskId` as `admin`.
8. Query `taskId` again as `user`.
9. Assert that the status is approved.

This feature requires:

- Multiple actor profiles, such as user, admin, auditor, merchant, or buyer.
- Independent auth state per actor.
- Scenario steps that specify which actor performs each request.
- Variable extraction from previous responses.
- Variable injection into later requests.
- Step-level assertions.
- A scenario execution report.

The agent should be able to generate scenario drafts from natural language, but users should be able to review accounts, request payloads, and assertions before execution.

### 4.7 Analyze Failures

When an API call fails, the agent should explain:

- What request was sent
- What response was received
- Why the result may be wrong
- Which source files are likely related
- What the developer should inspect next

In the MVP, the agent gives suggestions but does not automatically modify backend code.

## 5. MVP Scope

### Included

- Local web app.
- Local agent server.
- TypeScript full-stack implementation.
- Project setup screen.
- Base URL and environment configuration.
- API endpoint scanning.
- Initial support for NestJS controllers.
- API explorer view.
- Manual request execution.
- Natural-language API search.
- AI-assisted request draft generation.
- API call result explanation.
- Recent request history.
- Multi-actor scenario data model.
- Manual multi-actor scenario execution for simple flows.

### Excluded From MVP

- Cloud sync.
- Multi-user collaboration.
- Team permission management.
- CI/CD integration.
- Automatic backend code fixes.
- Full OpenAPI import/export.
- Support for all backend frameworks.
- Advanced test assertion engine.
- Fully automatic complex business-flow discovery.

## 6. Success Criteria

The MVP is successful when a user can:

1. Open the local web app.
2. Add a backend project path and base URL.
3. Scan a NestJS project.
4. See discovered API endpoints.
5. Ask the agent about an endpoint.
6. Let the agent build a request.
7. Execute the request against the local backend.
8. Understand the response and any likely issue.
9. Configure two actor profiles and run a simple cross-role scenario.

## 7. Product Interface

### Main Layout

Use a three-panel workbench layout:

- Left: API Explorer
- Center: Agent Chat
- Right: Request / Response Inspector

### Top Bar

- Current project
- Current environment
- Base URL
- Scan button
- Agent/model status

### Left Panel: API Explorer

- Search input
- Grouped endpoint list
- Method badges
- Path display
- Scan status

### Center Panel: Agent Chat

- User natural-language input
- Agent task steps
- Endpoint matches
- Request execution summaries
- Scenario drafts and execution progress
- Failure analysis

### Right Panel: Inspector

- Request method and URL
- Headers
- Query parameters
- Path parameters
- Body
- Response status
- Response headers
- Response body
- Source file reference

### Scenario View

- Actor profiles
- Scenario step list
- Per-step request and response
- Extracted variables
- Assertions
- Execution report

## 8. Roadmap

### Phase 1: Working MVP

- Scaffold monorepo.
- Build frontend workbench layout.
- Build Fastify local server.
- Implement project configuration.
- Implement NestJS scanner.
- Implement endpoint storage.
- Implement manual request runner.
- Implement natural-language search and explanation.

### Phase 2: Smarter Request Generation

- Parse DTO classes.
- Infer body examples.
- Support authentication profiles.
- Support chained requests, such as login then query current user.
- Support multi-actor auth contexts.
- Save reusable request drafts.

### Phase 3: Multi-Actor Scenario Testing

- Create actor profiles for different accounts and roles.
- Maintain separate token/cookie/header state per actor.
- Build scenario steps across multiple endpoints.
- Extract variables from responses and inject them into later requests.
- Run flows such as user submits task and admin approves task.
- Display scenario reports.

### Phase 4: Test Generation

- Generate positive and negative test cases.
- Execute test cases in batch.
- Display test run reports.
- Save test history.

### Phase 5: Failure Diagnosis

- Read related source files during analysis.
- Connect response errors to handler and service code.
- Provide likely root cause ranking.
- Suggest missing tests.

### Phase 6: Framework Expansion

- Add Express support.
- Add Fastify backend project support.
- Add Spring Boot support if product direction expands beyond TypeScript.
