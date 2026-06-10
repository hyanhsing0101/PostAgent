export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type ParamLocation = 'path' | 'query' | 'body' | 'header';

export interface ApiSourceLocation {
  filePath: string;
  className?: string;
  methodName?: string;
  line?: number;
}

export interface ApiAuthInfo {
  required: boolean;
  strategy?: string;
  roles?: string[];
}

export interface ApiParam {
  name: string;
  in: ParamLocation;
  required: boolean;
  type?: string;
  description?: string;
  example?: unknown;
}

export interface ApiEndpoint {
  id: string;
  projectId: string;
  method: HttpMethod;
  path: string;
  summary?: string;
  source: ApiSourceLocation;
  params: ApiParam[];
  auth?: ApiAuthInfo;
  details?: ApiEndpointDetails;
}

export interface ApiEndpointDetails {
  purpose?: string;
  requestSummary?: string;
  responseSummary?: string;
  callTips?: string[];
  requestExample?: unknown;
}

export interface ProjectConfig {
  id: string;
  name: string;
  framework: 'generic' | 'nestjs' | 'express' | 'gin' | 'unknown';
  projectPath: string;
  baseUrl: string;
  defaultHeaders: Record<string, string>;
}

export interface RouteFileCandidate {
  filePath: string;
  relativePath: string;
  score: number;
  reasons: string[];
  endpointCount: number;
}

export interface ProjectScanResult {
  project: ProjectConfig;
  endpoints: ApiEndpoint[];
  routeFiles: RouteFileCandidate[];
  scannedAt: string;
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
  authMemory?: AuthMemorySnapshot;
}

export interface AuthMemorySnapshot {
  token?: string;
  tokenSource?: string;
  updatedAt?: string;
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
  description?: string;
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

export interface ScenarioStepRun {
  stepId: string;
  status: 'pending' | 'running' | 'passed' | 'failed';
  result?: ApiCallResult;
  extractedVariables?: Record<string, unknown>;
  error?: string;
}

export interface ScenarioRun {
  id: string;
  scenarioId: string;
  status: 'pending' | 'running' | 'passed' | 'failed';
  startedAt: string;
  finishedAt?: string;
  steps: ScenarioStepRun[];
}
