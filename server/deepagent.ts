import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ConfigStore } from "./config.ts";
import { listSiteTools } from "./ops.ts";
import { HttpError, clampInt, isPlainObject, redactSecrets, trimError } from "./util.ts";

/**
 * DeepAgent 接入：把本控制台的 MCP 站点以声明式外部工具接入 deep-agent 服务，
 * 并支持模型参数配置、SSE 对话代理与会话读取。
 *
 * 安全纪律：
 * - DeepAgent 连接密钥 / 模型 api_key / bridge token 只用 ConfigStore 主密钥加密落盘，不回显明文。
 * - 发给 deep-agent 的 MCP 调用经 `/api/agent/mcp-bridge/:siteId`，由独立 bridge token 鉴权。
 * - 所有上游错误统一包装为 502，避免 DeepAgent 的 401 导致控制台误登出。
 */

export const BRIDGE_SOURCE_NAME = "lan-ops-bridge";
export const TOOL_PREFIX = "lanops_";
export const MAX_EXTERNAL_TOOLS = 32;

const DEEPAGENT_VERSION = 1;
const MAX_EXTRA_BODY_BYTES = 16 * 1024;
const BASE_URL_MAX = 2048;
const DEFAULT_TENANT = "lan-ops";
const DEFAULT_USER = "admin";
const WORK_MODES = ["", "auto", "approval", "plan"] as const;

export type DeepAgentWorkMode = (typeof WORK_MODES)[number];

export type DeepAgentModelSettings = {
  model: string;
  baseUrl: string;
  apiKeyEncrypted: string | null;
  temperature: number | null;
  maxTokens: number | null;
  extraBody: Record<string, unknown> | null;
  ignoreTls: boolean | null;
};

export type DeepAgentSettings = {
  version: 1;
  enabled: boolean;
  baseUrl: string;
  scopeSecretEncrypted: string | null;
  scopeTokenEncrypted: string | null;
  scopeTenant: string;
  scopeUser: string;
  grantTokenEncrypted: string | null;
  bridgeBaseUrl: string;
  bridgeTokenEncrypted: string;
  linkedSiteIds: string[];
  workMode: DeepAgentWorkMode;
  model: DeepAgentModelSettings;
};

export type DeepAgentConfigView = {
  enabled: boolean;
  baseUrl: string;
  bridgeBaseUrl: string;
  scopeTenant: string;
  scopeUser: string;
  hasScopeSecret: boolean;
  hasScopeToken: boolean;
  hasGrantToken: boolean;
  hasBridgeToken: boolean;
  linkedSiteIds: string[];
  workMode: DeepAgentWorkMode;
  model: {
    model: string;
    baseUrl: string;
    hasApiKey: boolean;
    temperature: number | null;
    maxTokens: number | null;
    extraBody: Record<string, unknown> | null;
    ignoreTls: boolean | null;
  };
};

export type DeepAgentStoreOptions = {
  dataDir: string;
  cluster: ConfigStore;
};

function emptyModel(): DeepAgentModelSettings {
  return {
    model: "",
    baseUrl: "",
    apiKeyEncrypted: null,
    temperature: null,
    maxTokens: null,
    extraBody: null,
    ignoreTls: null,
  };
}

function defaultSettings(cluster: ConfigStore): DeepAgentSettings {
  return {
    version: DEEPAGENT_VERSION,
    enabled: true,
    baseUrl: "",
    scopeSecretEncrypted: null,
    scopeTokenEncrypted: null,
    scopeTenant: DEFAULT_TENANT,
    scopeUser: DEFAULT_USER,
    grantTokenEncrypted: null,
    bridgeBaseUrl: "",
    bridgeTokenEncrypted: cluster.encryptSecret(crypto.randomBytes(24).toString("base64url")),
    linkedSiteIds: [],
    workMode: "",
    model: emptyModel(),
  };
}

function writePrivateJson(filePath: string, payload: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // 某些文件系统不支持 chmod；不阻断启动
  }
}

function validateBaseUrl(
  value: unknown,
  field: string,
  allowEmpty: boolean
): string {
  if (typeof value !== "string") {
    throw new HttpError(400, "INVALID_URL", `${field} 必须是字符串`);
  }
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!trimmed) {
    if (allowEmpty) return "";
    throw new HttpError(400, "INVALID_URL", `${field} 不能为空`);
  }
  if (trimmed.length > BASE_URL_MAX) {
    throw new HttpError(400, "INVALID_URL", `${field} 不能超过 ${BASE_URL_MAX} 字符`);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new HttpError(400, "INVALID_URL", `${field} 不是合法 URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new HttpError(400, "INVALID_URL", `${field} 必须以 http:// 或 https:// 开头`);
  }
  if (parsed.username || parsed.password) {
    throw new HttpError(400, "INVALID_URL", `${field} 不能包含用户名或密码`);
  }
  return trimmed;
}

function validateScopeName(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new HttpError(400, "INVALID_ARGUMENT", `${field} 必须是字符串`);
  }
  const trimmed = value.trim();
  if (!trimmed) throw new HttpError(400, "INVALID_ARGUMENT", `${field} 不能为空`);
  if (trimmed.length > 256 || /[\u0000-\u001f]/.test(trimmed)) {
    throw new HttpError(400, "INVALID_ARGUMENT", `${field} 不合法`);
  }
  return trimmed;
}

function parseNullableNumber(value: unknown, min: number, max: number, field: string): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new HttpError(400, "INVALID_ARGUMENT", `${field} 必须是数字或留空`);
  }
  if (value < min || value > max) {
    throw new HttpError(400, "INVALID_ARGUMENT", `${field} 必须在 ${min} ~ ${max} 之间`);
  }
  return value;
}

function validateExtraBody(value: unknown): Record<string, unknown> | null {
  if (value === null || value === undefined) return null;
  if (!isPlainObject(value)) {
    throw new HttpError(400, "INVALID_ARGUMENT", "model.extraBody 必须是 JSON 对象或留空");
  }
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch {
    throw new HttpError(400, "INVALID_ARGUMENT", "model.extraBody 无法序列化");
  }
  if (serialized.length > MAX_EXTRA_BODY_BYTES) {
    throw new HttpError(400, "INVALID_ARGUMENT", "model.extraBody 过大");
  }
  return JSON.parse(serialized) as Record<string, unknown>;
}

function parseSettings(raw: unknown, base: DeepAgentSettings): DeepAgentSettings {
  if (!isPlainObject(raw)) return base;
  const modelRaw = isPlainObject(raw.model) ? raw.model : {};
  const linked = Array.isArray(raw.linkedSiteIds)
    ? [
        ...new Set(
          raw.linkedSiteIds
            .filter((item): item is string => typeof item === "string" && item.trim() !== "")
            .map((item) => item.trim())
        ),
      ].slice(0, 64)
    : [];
  return {
    version: DEEPAGENT_VERSION,
    enabled: raw.enabled !== false,
    baseUrl: typeof raw.baseUrl === "string" ? raw.baseUrl.trim().replace(/\/+$/, "") : "",
    scopeSecretEncrypted:
      typeof raw.scopeSecretEncrypted === "string" && raw.scopeSecretEncrypted
        ? raw.scopeSecretEncrypted
        : null,
    scopeTokenEncrypted:
      typeof raw.scopeTokenEncrypted === "string" && raw.scopeTokenEncrypted
        ? raw.scopeTokenEncrypted
        : null,
    scopeTenant:
      typeof raw.scopeTenant === "string" && raw.scopeTenant.trim()
        ? raw.scopeTenant.trim()
        : DEFAULT_TENANT,
    scopeUser:
      typeof raw.scopeUser === "string" && raw.scopeUser.trim()
        ? raw.scopeUser.trim()
        : DEFAULT_USER,
    grantTokenEncrypted:
      typeof raw.grantTokenEncrypted === "string" && raw.grantTokenEncrypted
        ? raw.grantTokenEncrypted
        : null,
    bridgeBaseUrl:
      typeof raw.bridgeBaseUrl === "string" ? raw.bridgeBaseUrl.trim().replace(/\/+$/, "") : "",
    bridgeTokenEncrypted:
      typeof raw.bridgeTokenEncrypted === "string" && raw.bridgeTokenEncrypted
        ? raw.bridgeTokenEncrypted
        : base.bridgeTokenEncrypted,
    linkedSiteIds: linked,
    workMode: WORK_MODES.includes(raw.workMode as DeepAgentWorkMode)
      ? (raw.workMode as DeepAgentWorkMode)
      : "",
    model: {
      model: typeof modelRaw.model === "string" ? modelRaw.model.trim() : "",
      baseUrl: typeof modelRaw.baseUrl === "string" ? modelRaw.baseUrl.trim().replace(/\/+$/, "") : "",
      apiKeyEncrypted:
        typeof modelRaw.apiKeyEncrypted === "string" && modelRaw.apiKeyEncrypted
          ? modelRaw.apiKeyEncrypted
          : null,
      temperature:
        typeof modelRaw.temperature === "number" && Number.isFinite(modelRaw.temperature)
          ? modelRaw.temperature
          : null,
      maxTokens:
        typeof modelRaw.maxTokens === "number" && Number.isFinite(modelRaw.maxTokens)
          ? Math.trunc(modelRaw.maxTokens)
          : null,
      extraBody: isPlainObject(modelRaw.extraBody) ? modelRaw.extraBody : null,
      ignoreTls: typeof modelRaw.ignoreTls === "boolean" ? modelRaw.ignoreTls : null,
    },
  };
}

export class DeepAgentStore {
  readonly filePath: string;
  private readonly cluster: ConfigStore;
  private settings: DeepAgentSettings;

  constructor(options: DeepAgentStoreOptions) {
    this.cluster = options.cluster;
    this.filePath = path.join(options.dataDir, "deepagent.json");
    const fallback = defaultSettings(options.cluster);
    let loaded = fallback;
    if (fs.existsSync(this.filePath)) {
      try {
        loaded = parseSettings(JSON.parse(fs.readFileSync(this.filePath, "utf8")), fallback);
      } catch {
        loaded = fallback;
      }
    }
    this.settings = loaded;
    this.persist();
  }

  private persist(): void {
    writePrivateJson(this.filePath, this.settings);
  }

  getInternal(): DeepAgentSettings {
    return structuredClone(this.settings);
  }

  toView(): DeepAgentConfigView {
    const s = this.settings;
    return {
      enabled: s.enabled,
      baseUrl: s.baseUrl,
      bridgeBaseUrl: s.bridgeBaseUrl,
      scopeTenant: s.scopeTenant,
      scopeUser: s.scopeUser,
      hasScopeSecret: Boolean(s.scopeSecretEncrypted),
      hasScopeToken: Boolean(s.scopeTokenEncrypted),
      hasGrantToken: Boolean(s.grantTokenEncrypted),
      hasBridgeToken: Boolean(s.bridgeTokenEncrypted),
      linkedSiteIds: [...s.linkedSiteIds],
      workMode: s.workMode,
      model: {
        model: s.model.model,
        baseUrl: s.model.baseUrl,
        hasApiKey: Boolean(s.model.apiKeyEncrypted),
        temperature: s.model.temperature,
        maxTokens: s.model.maxTokens,
        extraBody: s.model.extraBody ? structuredClone(s.model.extraBody) : null,
        ignoreTls: s.model.ignoreTls,
      },
    };
  }

  update(patch: unknown): DeepAgentConfigView {
    if (!isPlainObject(patch)) {
      throw new HttpError(400, "INVALID_CONFIG", "DeepAgent 配置必须是对象");
    }
    const next = structuredClone(this.settings);

    if (patch.enabled !== undefined) {
      if (typeof patch.enabled !== "boolean") {
        throw new HttpError(400, "INVALID_ARGUMENT", "enabled 必须是布尔值");
      }
      next.enabled = patch.enabled;
    }
    if (patch.baseUrl !== undefined) {
      next.baseUrl = validateBaseUrl(patch.baseUrl, "baseUrl", true);
    }
    if (patch.bridgeBaseUrl !== undefined) {
      next.bridgeBaseUrl = validateBaseUrl(patch.bridgeBaseUrl, "bridgeBaseUrl", true);
    }
    if (patch.scopeTenant !== undefined) {
      next.scopeTenant = validateScopeName(patch.scopeTenant, "scopeTenant");
    }
    if (patch.scopeUser !== undefined) {
      next.scopeUser = validateScopeName(patch.scopeUser, "scopeUser");
    }
    if (patch.workMode !== undefined) {
      if (!WORK_MODES.includes(patch.workMode as DeepAgentWorkMode)) {
        throw new HttpError(400, "INVALID_ARGUMENT", "workMode 取值必须是 auto / approval / plan 或留空");
      }
      next.workMode = patch.workMode as DeepAgentWorkMode;
    }
    if (patch.linkedSiteIds !== undefined) {
      if (!Array.isArray(patch.linkedSiteIds)) {
        throw new HttpError(400, "INVALID_ARGUMENT", "linkedSiteIds 必须是数组");
      }
      const ids = [
        ...new Set(
          patch.linkedSiteIds
            .filter((item): item is string => typeof item === "string")
            .map((item) => item.trim())
            .filter(Boolean)
        ),
      ];
      if (ids.length > 64) {
        throw new HttpError(400, "INVALID_ARGUMENT", "linkedSiteIds 最多 64 个");
      }
      const known = new Set(this.cluster.toView().sites.map((site) => site.id));
      for (const id of ids) {
        if (!known.has(id)) {
          throw new HttpError(400, "INVALID_ARGUMENT", `未知站点：${id}`);
        }
      }
      next.linkedSiteIds = ids;
    }

    this.applySecret(next, patch, "scopeSecret", "scopeSecretEncrypted", "clearScopeSecret");
    this.applySecret(next, patch, "scopeToken", "scopeTokenEncrypted", "clearScopeToken");
    this.applySecret(next, patch, "grantToken", "grantTokenEncrypted", "clearGrantToken");
    if (patch.rotateBridgeToken === true) {
      next.bridgeTokenEncrypted = this.cluster.encryptSecret(
        crypto.randomBytes(24).toString("base64url")
      );
    }

    if (patch.model !== undefined) {
      if (!isPlainObject(patch.model)) {
        throw new HttpError(400, "INVALID_ARGUMENT", "model 必须是对象");
      }
      const modelPatch = patch.model;
      if (modelPatch.model !== undefined) {
        if (typeof modelPatch.model !== "string") {
          throw new HttpError(400, "INVALID_ARGUMENT", "model.model 必须是字符串");
        }
        const value = modelPatch.model.trim();
        if (value.length > 128) {
          throw new HttpError(400, "INVALID_ARGUMENT", "model.model 不能超过 128 字符");
        }
        next.model.model = value;
      }
      if (modelPatch.baseUrl !== undefined) {
        next.model.baseUrl = validateBaseUrl(modelPatch.baseUrl, "model.baseUrl", true);
      }
      if (modelPatch.temperature !== undefined) {
        next.model.temperature = parseNullableNumber(
          modelPatch.temperature,
          0,
          2,
          "model.temperature"
        );
      }
      if (modelPatch.maxTokens !== undefined) {
        const value = parseNullableNumber(modelPatch.maxTokens, 1, 1_000_000, "model.maxTokens");
        next.model.maxTokens = value === null ? null : Math.trunc(value);
      }
      if (modelPatch.extraBody !== undefined) {
        next.model.extraBody = validateExtraBody(modelPatch.extraBody);
      }
      if (modelPatch.ignoreTls !== undefined) {
        if (modelPatch.ignoreTls !== null && typeof modelPatch.ignoreTls !== "boolean") {
          throw new HttpError(400, "INVALID_ARGUMENT", "model.ignoreTls 必须是布尔值或 null");
        }
        next.model.ignoreTls = modelPatch.ignoreTls;
      }
      if (modelPatch.clearApiKey === true || modelPatch.clearModelApiKey === true) {
        next.model.apiKeyEncrypted = null;
      } else if (typeof modelPatch.apiKey === "string" && modelPatch.apiKey.trim() !== "") {
        next.model.apiKeyEncrypted = this.cluster.encryptSecret(modelPatch.apiKey.trim());
      }
    }

    this.persistCandidate(next);
    this.settings = next;
    return this.toView();
  }

  private applySecret(
    target: DeepAgentSettings,
    patch: Record<string, unknown>,
    plainField: string,
    encryptedField:
      | "scopeSecretEncrypted"
      | "scopeTokenEncrypted"
      | "grantTokenEncrypted",
    clearField: string
  ): void {
    if (patch[clearField] === true) {
      target[encryptedField] = null;
      return;
    }
    const raw = patch[plainField];
    if (typeof raw === "string" && raw.trim() !== "") {
      target[encryptedField] = this.cluster.encryptSecret(raw.trim());
    }
  }

  private persistCandidate(candidate: DeepAgentSettings): void {
    writePrivateJson(this.filePath, candidate);
  }

  scopeSecret(): string {
    return this.settings.scopeSecretEncrypted
      ? this.cluster.decryptSecret(this.settings.scopeSecretEncrypted)
      : "";
  }

  scopeToken(): string {
    return this.settings.scopeTokenEncrypted
      ? this.cluster.decryptSecret(this.settings.scopeTokenEncrypted)
      : "";
  }

  grantToken(): string {
    return this.settings.grantTokenEncrypted
      ? this.cluster.decryptSecret(this.settings.grantTokenEncrypted)
      : "";
  }

  bridgeToken(): string {
    return this.cluster.decryptSecret(this.settings.bridgeTokenEncrypted);
  }

  modelApiKey(): string {
    return this.settings.model.apiKeyEncrypted
      ? this.cluster.decryptSecret(this.settings.model.apiKeyEncrypted)
      : "";
  }
}

/** 与 deep_agent_tools.agent_scope.issue_agent_scope 完全同构的短期作用域令牌。 */
export function issueAgentScopeToken(
  tenantId: string,
  userId: string,
  secret: string,
  nowMs = Date.now()
): string {
  const issued = Math.floor(nowMs / 1000);
  const payload = JSON.stringify({
    v: 1,
    t: tenantId,
    u: userId,
    iat: issued,
    exp: issued + 600,
  });
  const encoded = Buffer.from(payload, "utf8").toString("base64url");
  const signature = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

export function resolveScopeToken(store: DeepAgentStore): string {
  const secret = store.scopeSecret();
  if (secret) {
    const settings = store.getInternal();
    return issueAgentScopeToken(settings.scopeTenant, settings.scopeUser, secret);
  }
  const token = store.scopeToken();
  if (token) return token;
  throw new HttpError(
    400,
    "DEEPAGENT_SCOPE_MISSING",
    "未配置 DeepAgent 作用域密钥（推荐）或作用域 Token"
  );
}

function agentBaseUrl(settings: DeepAgentSettings): string {
  if (!settings.enabled) {
    throw new HttpError(400, "DEEPAGENT_DISABLED", "DeepAgent 接入未启用");
  }
  if (!settings.baseUrl) {
    throw new HttpError(400, "DEEPAGENT_NOT_CONFIGURED", "尚未配置 DeepAgent 服务地址");
  }
  return settings.baseUrl;
}

function agentHeaders(store: DeepAgentStore, scopeToken?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-IKC-Agent-Scope": scopeToken ?? resolveScopeToken(store),
  };
  const grant = store.grantToken();
  if (grant) headers["X-IKC-Agent-Grant"] = grant;
  return headers;
}

function secretsOf(store: DeepAgentStore): string[] {
  const secrets: string[] = [];
  const add = (read: () => string) => {
    try {
      const value = read();
      if (value) secrets.push(value);
    } catch {
      // 主密钥不匹配时不让脱敏逻辑掩盖真正错误
    }
  };
  add(() => store.scopeSecret());
  add(() => store.scopeToken());
  add(() => store.grantToken());
  add(() => store.bridgeToken());
  add(() => store.modelApiKey());
  return secrets;
}

function upstreamMessage(payload: unknown, fallback: string): { code: string; message: string } {
  if (!isPlainObject(payload)) return { code: "", message: fallback };
  const code = typeof payload.errCode === "string" ? payload.errCode : "";
  const reason =
    typeof payload.reason === "string"
      ? payload.reason
      : typeof payload.error === "string"
        ? payload.error
        : typeof payload.detail === "string"
          ? payload.detail
          : fallback;
  return { code, message: reason };
}

async function deepAgentJson(
  store: DeepAgentStore,
  pathname: string,
  options: {
    method?: string;
    body?: unknown;
    timeoutMs?: number;
    scope?: string;
  } = {}
): Promise<unknown> {
  const settings = store.getInternal();
  const baseUrl = agentBaseUrl(settings);
  const url = `${baseUrl}${pathname}`;
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(options.scope !== undefined
      ? {
          "X-IKC-Agent-Scope": options.scope,
          ...(store.grantToken() ? { "X-IKC-Agent-Grant": store.grantToken() } : {}),
        }
      : pathname.endsWith("/health")
        ? {}
        : agentHeaders(store)),
  };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? "GET",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    const message =
      name === "TimeoutError" || name === "AbortError"
        ? `DeepAgent 请求超时：${pathname}`
        : `无法连接 DeepAgent（${baseUrl}）：${trimError(error)}`;
    throw new HttpError(502, "DEEPAGENT_UNREACHABLE", redactSecrets(message, secretsOf(store)));
  }
  const text = await response.text();
  let payload: unknown = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }
  if (isPlainObject(payload) && payload.status === "ok" && "data" in payload) {
    return payload.data;
  }
  if (isPlainObject(payload) && payload.status === "error") {
    const info = upstreamMessage(payload, `DeepAgent 返回 HTTP ${response.status}`);
    const message = redactSecrets(
      `DeepAgent 错误${info.code ? `（${info.code}）` : ""}：${info.message}`,
      secretsOf(store)
    );
    throw new HttpError(502, "DEEPAGENT_ERROR", message);
  }
  if (!response.ok) {
    const info = upstreamMessage(payload, text.slice(0, 300) || `DeepAgent HTTP ${response.status}`);
    throw new HttpError(
      502,
      "DEEPAGENT_ERROR",
      redactSecrets(`DeepAgent HTTP ${response.status}：${info.message}`, secretsOf(store))
    );
  }
  return payload;
}

export async function deepAgentHealth(baseUrl: string): Promise<Record<string, unknown>> {
  const url = `${baseUrl.replace(/\/+$/, "")}/api/agent/health`;
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8_000),
    });
  } catch (error) {
    throw new HttpError(502, "DEEPAGENT_UNREACHABLE", `无法连接 DeepAgent（${baseUrl}）：${trimError(error)}`);
  }
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok || !isPlainObject(payload) || payload.status !== "ok" || !isPlainObject(payload.data)) {
    throw new HttpError(502, "DEEPAGENT_ERROR", `DeepAgent 健康检查失败（HTTP ${response.status}）`);
  }
  return payload.data;
}

export async function testDeepAgent(store: DeepAgentStore): Promise<Record<string, unknown>> {
  const settings = store.getInternal();
  const baseUrl = agentBaseUrl(settings);
  const health = await deepAgentHealth(baseUrl);
  let scopeConfigured = true;
  let remote: Record<string, unknown> | null = null;
  try {
    const configData = (await deepAgentJson(store, "/api/agent/config", { timeoutMs: 10_000 })) as Record<
      string,
      unknown
    >;
    remote = {
      ready: configData?.ready === true,
      lastError: typeof configData?.lastError === "string" ? configData.lastError : "",
      workModes: Array.isArray(configData?.workModes) ? configData.workModes : [],
      model: isPlainObject(configData?.config) && isPlainObject(configData.config.model)
        ? configData.config.model
        : null,
    };
  } catch (error) {
    if (error instanceof HttpError && error.code === "DEEPAGENT_SCOPE_MISSING") {
      scopeConfigured = false;
    } else {
      throw error;
    }
  }
  return { reachable: true, health, scopeConfigured, remote };
}

export async function getDeepAgentRemote(store: DeepAgentStore): Promise<Record<string, unknown>> {
  const settings = store.getInternal();
  const baseUrl = agentBaseUrl(settings);
  const health = await deepAgentHealth(baseUrl);
  const configData = (await deepAgentJson(store, "/api/agent/config", { timeoutMs: 10_000 })) as Record<
    string,
    unknown
  >;
  let tools: unknown = null;
  try {
    tools = await deepAgentJson(store, "/api/agent/tools", { timeoutMs: 10_000 });
  } catch {
    tools = null;
  }
  return { health, ...configData, tools };
}

export async function getDeepAgentTools(store: DeepAgentStore): Promise<unknown> {
  return deepAgentJson(store, "/api/agent/tools", { timeoutMs: 15_000 });
}

export async function listDeepAgentSessions(
  store: DeepAgentStore,
  limit = 50
): Promise<unknown> {
  return deepAgentJson(store, `/api/agent/sessions?limit=${clampInt(limit, 50, 1, 500)}`, {
    timeoutMs: 10_000,
  });
}

export async function getDeepAgentSession(
  store: DeepAgentStore,
  threadId: string
): Promise<unknown> {
  return deepAgentJson(store, `/api/agent/sessions/${encodeURIComponent(threadId)}?limit=500`, {
    timeoutMs: 10_000,
  });
}

export async function deleteDeepAgentSession(
  store: DeepAgentStore,
  threadId: string
): Promise<unknown> {
  return deepAgentJson(store, `/api/agent/sessions/${encodeURIComponent(threadId)}`, {
    method: "DELETE",
    timeoutMs: 10_000,
  });
}

/**
 * 打开 DeepAgent SSE 流。非 2xx 响应在返回前解析成统一 JSON 错误（HTTP 502），
 * 避免把上游 401 透传成控制台 401。
 */
export async function openDeepAgentStream(
  store: DeepAgentStore,
  pathname: string,
  body: Record<string, unknown>,
  signal: AbortSignal
): Promise<Response> {
  const settings = store.getInternal();
  const baseUrl = agentBaseUrl(settings);
  const url = `${baseUrl}${pathname}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        ...agentHeaders(store),
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    const name = error instanceof Error ? error.name : "";
    const message =
      name === "TimeoutError" || name === "AbortError"
        ? `DeepAgent 请求超时：${pathname}`
        : `无法连接 DeepAgent（${baseUrl}）：${trimError(error)}`;
    throw new HttpError(502, "DEEPAGENT_UNREACHABLE", redactSecrets(message, secretsOf(store)));
  }
  const contentType = String(response.headers.get("content-type") ?? "").toLowerCase();
  if (response.ok && contentType.includes("text/event-stream") && response.body) {
    return response;
  }
  const text = await response.text();
  let payload: unknown = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }
  const info = upstreamMessage(payload, text.slice(0, 300) || `DeepAgent HTTP ${response.status}`);
  throw new HttpError(
    502,
    "DEEPAGENT_ERROR",
    redactSecrets(
      `DeepAgent 流式请求失败（HTTP ${response.status}${info.code ? `，${info.code}` : ""}）：${info.message}`,
      secretsOf(store)
    )
  );
}

function sanitizeToolPart(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function siteToolPrefix(siteId: string): string {
  return `${TOOL_PREFIX}${sanitizeToolPart(siteId).slice(0, 24) || "site"}`;
}

function buildExternalTools(
  site: { id: string; name: string },
  toolNames: string[],
  bridgeBaseUrl: string,
  hasTools: boolean
): Array<Record<string, unknown>> {
  const prefix = siteToolPrefix(site.id);
  const toolsName = `${prefix}_tools`;
  const listSummary = toolNames.length
    ? `已发现工具：${toolNames.slice(0, 24).join(", ")}${toolNames.length > 24 ? " …" : ""}。`
    : "同步时未能读取工具列表，请先调用工具清单接口。";
  const description =
    `调用 LAN Ops MCP 站点「${site.name}」(#${site.id}) 的任意工具。` +
    `先用 ${toolsName} 获取工具名与 inputSchema，再传 tool 与 arguments_json（JSON 对象字符串）。` +
    `${listSummary} 该入口可执行远端命令 / 文件写入等写操作，调用前需确认影响范围。`;
  return [
    {
      name: prefix,
      url: `${bridgeBaseUrl}/api/agent/mcp-bridge/${encodeURIComponent(site.id)}`,
      method: "POST",
      title: `${site.name} MCP`,
      description,
      params: [
        {
          name: "tool",
          type: "string",
          required: true,
          description: "MCP 工具名（先从工具清单获取）",
          location: "body",
        },
        {
          name: "arguments_json",
          type: "string",
          required: false,
          description: "JSON 对象字符串；无参数可留空",
          location: "body",
        },
      ],
      auth_ref: `source:${BRIDGE_SOURCE_NAME}`,
      writable: true,
      timeout_seconds: 30,
      max_chars: 12000,
      enabled: true,
    },
    {
      name: toolsName,
      url: `${bridgeBaseUrl}/api/agent/mcp-bridge/${encodeURIComponent(site.id)}/tools`,
      method: "POST",
      title: `${site.name} MCP tools`,
      description: hasTools
        ? `列出 LAN Ops MCP 站点「${site.name}」(#${site.id}) 的工具名称、描述与 inputSchema。`
        : `刷新 LAN Ops MCP 站点「${site.name}」(#${site.id}) 的工具清单与 inputSchema。`,
      params: [],
      auth_ref: `source:${BRIDGE_SOURCE_NAME}`,
      writable: false,
      timeout_seconds: 30,
      max_chars: 12000,
      enabled: true,
    },
  ];
}

function buildModelPatch(store: DeepAgentStore): Record<string, unknown> {
  const settings = store.getInternal();
  const model = settings.model;
  const patch: Record<string, unknown> = {};
  if (model.model) patch.model = model.model;
  if (model.baseUrl) patch.base_url = model.baseUrl;
  const apiKey = store.modelApiKey();
  if (apiKey) patch.api_key = apiKey;
  if (model.temperature !== null) patch.temperature = model.temperature;
  if (model.maxTokens !== null) patch.max_tokens = model.maxTokens;
  if (model.extraBody !== null) patch.extra_body = model.extraBody;
  if (model.ignoreTls !== null) patch.ignore_tls = model.ignoreTls;
  return patch;
}

export type DeepAgentSyncResult = {
  bridgeBaseUrl: string;
  bridgeSource: { name: string; action: "created" | "updated" };
  sites: Array<{
    siteId: string;
    name: string;
    ok: boolean;
    toolCount: number;
    error: string | null;
  }>;
  tools: string[];
  modelKeys: string[];
  workMode: string | null;
  ready: boolean;
  lastError: string;
  warnings: string[];
};

export async function syncDeepAgent(
  store: DeepAgentStore,
  cluster: ConfigStore,
  requestOrigin: string
): Promise<DeepAgentSyncResult> {
  const settings = store.getInternal();
  agentBaseUrl(settings);
  const scopeToken = resolveScopeToken(store);
  const bridgeBaseUrl = validateBaseUrl(
    settings.bridgeBaseUrl || requestOrigin,
    "bridgeBaseUrl",
    false
  );
  const bridgeToken = store.bridgeToken();

  const configData = (await deepAgentJson(store, "/api/agent/config", {
    timeoutMs: 15_000,
    scope: scopeToken,
  })) as Record<string, unknown>;
  const remoteConfig = isPlainObject(configData?.config) ? configData.config : {};
  const remoteTools = isPlainObject(remoteConfig.tools) ? remoteConfig.tools : {};

  // 通过单源 CRUD 管理 bridge 源，避免整段替换 sources 时把其它源的掩码 api_key 写坏。
  const sourcePayload = {
    name: BRIDGE_SOURCE_NAME,
    endpoint: bridgeBaseUrl,
    apiKey: bridgeToken,
    description: "LAN Ops MCP bridge（由 lan-ops-cluster 管理；禁用以免被检索工具调用）",
    defaultKbIds: [],
    timeoutSeconds: 30,
    enabled: false,
  };
  const sourcesData = (await deepAgentJson(store, "/api/agent/sources", {
    timeoutMs: 10_000,
    scope: scopeToken,
  })) as Record<string, unknown>;
  const sources = Array.isArray(sourcesData?.sources) ? sourcesData.sources : [];
  const exists = sources.some(
    (item) => isPlainObject(item) && item.name === BRIDGE_SOURCE_NAME
  );
  if (exists) {
    await deepAgentJson(store, `/api/agent/sources/${encodeURIComponent(BRIDGE_SOURCE_NAME)}`, {
      method: "PUT",
      body: sourcePayload,
      timeoutMs: 15_000,
      scope: scopeToken,
    });
  } else {
    await deepAgentJson(store, "/api/agent/sources", {
      method: "POST",
      body: sourcePayload,
      timeoutMs: 15_000,
      scope: scopeToken,
    });
  }

  const siteResults: DeepAgentSyncResult["sites"] = [];
  const external: Array<Record<string, unknown>> = [];
  const warnings: string[] = [];
  const linkedSites = settings.linkedSiteIds
    .map((id) => cluster.toView().sites.find((site) => site.id === id))
    .filter((site): site is NonNullable<typeof site> => Boolean(site));

  for (const site of linkedSites) {
    let toolNames: string[] = [];
    let error: string | null = null;
    let hasTools = false;
    try {
      const listed = await listSiteTools(cluster, site.id);
      toolNames = listed.tools.map((tool) => tool.name);
      hasTools = true;
    } catch (caught) {
      error = trimError(caught, 300);
      warnings.push(`站点 ${site.name} (#${site.id}) 工具列表获取失败：${error}`);
    }
    siteResults.push({
      siteId: site.id,
      name: site.name,
      ok: hasTools,
      toolCount: toolNames.length,
      error,
    });
    external.push(...buildExternalTools(site, toolNames, bridgeBaseUrl, hasTools));
  }

  const keptExternal = (
    Array.isArray(remoteTools.external) ? remoteTools.external : []
  ).filter(
    (item): item is Record<string, unknown> =>
      isPlainObject(item) &&
      typeof item.name === "string" &&
      !item.name.startsWith(TOOL_PREFIX)
  );
  if (keptExternal.length + external.length > MAX_EXTERNAL_TOOLS) {
    throw new HttpError(
      400,
      "DEEPAGENT_TOOL_LIMIT",
      `DeepAgent 外部工具最多 ${MAX_EXTERNAL_TOOLS} 个；保留其它工具 ${keptExternal.length} 个后，无法再接入 ${external.length} 个 LAN Ops 工具`
    );
  }
  const disabledGroups = Array.isArray(remoteTools.disabled_groups)
    ? remoteTools.disabled_groups.filter((item): item is string => typeof item === "string")
    : [];
  const disabledTools = Array.isArray(remoteTools.disabled_tools)
    ? remoteTools.disabled_tools.filter(
        (item): item is string => typeof item === "string" && !item.startsWith(TOOL_PREFIX)
      )
    : [];

  const modelPatch = buildModelPatch(store);
  const patch: Record<string, unknown> = {
    tools: {
      disabled_groups: disabledGroups,
      disabled_tools: disabledTools,
      external: [...keptExternal, ...external],
    },
  };
  if (Object.keys(modelPatch).length > 0) patch.model = modelPatch;
  if (settings.workMode) patch.work_mode = settings.workMode;

  const updated = (await deepAgentJson(store, "/api/agent/config", {
    method: "PUT",
    body: patch,
    timeoutMs: 20_000,
    scope: scopeToken,
  })) as Record<string, unknown>;

  return {
    bridgeBaseUrl,
    bridgeSource: { name: BRIDGE_SOURCE_NAME, action: exists ? "updated" : "created" },
    sites: siteResults,
    tools: external
      .map((item) => item.name)
      .filter((name): name is string => typeof name === "string"),
    modelKeys: Object.keys(modelPatch),
    workMode: settings.workMode || null,
    ready: updated?.ready === true,
    lastError: typeof updated?.lastError === "string" ? updated.lastError : "",
    warnings,
  };
}

export function verifyBridgeToken(store: DeepAgentStore, candidate: unknown): boolean {
  if (typeof candidate !== "string" || candidate.length === 0) return false;
  let expected: string;
  try {
    expected = store.bridgeToken();
  } catch {
    return false;
  }
  const digestA = crypto.createHash("sha256").update(candidate).digest();
  const digestB = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

/** deep-agent 外部工具的响应约定：errCode=000000 为成功，否则按原码归因。 */
export function bridgeSuccess(data: unknown): Record<string, unknown> {
  return { errCode: "000000", errMsg: "success", data };
}

export function bridgeFailure(code: string, message: string): Record<string, unknown> {
  return {
    ok: false,
    errCode: code && code !== "000000" ? code : "100001",
    errMsg: message,
  };
}

export function parseArgumentsJson(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null || raw === "") return {};
  if (isPlainObject(raw)) return raw;
  if (typeof raw !== "string") {
    throw new HttpError(400, "INVALID_ARGS", "arguments_json 必须是 JSON 对象字符串");
  }
  const trimmed = raw.trim();
  if (!trimmed) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new HttpError(400, "INVALID_ARGS", "arguments_json 不是合法 JSON");
  }
  if (!isPlainObject(parsed)) {
    throw new HttpError(400, "INVALID_ARGS", "arguments_json 必须是 JSON 对象");
  }
  return parsed;
}
