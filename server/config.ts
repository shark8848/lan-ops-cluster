import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { HttpError, clampInt, isPlainObject } from "./util.ts";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_DATA_DIR = path.join(PROJECT_ROOT, "data");

export type SitePreset = {
  id: string;
  name: string;
  endpoint: string;
  workspace: string;
  tokenEnv: string;
  tokenFile: string;
  bashrcTokenVar?: string;
};

/** 目前 ikc-demo 约定的 5 个 LAN Operations MCP 站点（docs/MCP远程运维多站点.md）。 */
export const SITE_PRESETS: readonly SitePreset[] = [
  {
    id: "19",
    name: "站点 19",
    endpoint: "https://10.88.205.19:8180/mcp",
    workspace: "/ikc/ikc-6.0",
    tokenEnv: "LAN_AGENT_TOKEN",
    tokenFile: ".config/ikc-lan-agent-token",
    bashrcTokenVar: "LAN_AGENT_TOKEN",
  },
  {
    id: "147",
    name: "站点 147",
    endpoint: "https://10.86.25.147:8080/mcp",
    workspace: "/easkapp/easkapp/lan-workspace",
    tokenEnv: "LAN_AGENT_TOKEN_147",
    tokenFile: ".config/ikc-lan-agent-token-147",
  },
  {
    id: "31",
    name: "站点 31",
    endpoint: "https://10.88.155.31:8080/mcp",
    workspace: "/home/ikc",
    tokenEnv: "LAN_AGENT_TOKEN_31",
    tokenFile: ".config/ikc-lan-agent-token-31",
  },
  {
    id: "37",
    name: "站点 37",
    endpoint: "https://10.98.23.37:8080/mcp",
    workspace: "/kms/lan-workspace",
    tokenEnv: "LAN_AGENT_TOKEN_37",
    tokenFile: ".config/ikc-lan-agent-token-37",
  },
  {
    id: "66",
    name: "站点 66",
    endpoint: "https://10.88.155.66:8080/mcp",
    workspace: "/ikc/lan-workspace",
    tokenEnv: "LAN_AGENT_TOKEN_66",
    tokenFile: ".config/ikc-lan-agent-token-66",
  },
];

export type ClusterSettings = {
  monitorIntervalMs: number;
  statusTimeoutMs: number;
};

export type StoredSite = {
  id: string;
  name: string;
  endpoint: string;
  workspace: string;
  timeoutMs: number;
  tlsVerify: boolean;
  enabled: boolean;
  tokenEncrypted: string | null;
  tokenUpdatedAt: number | null;
  tokenSource: string | null;
};

export type SiteView = Omit<StoredSite, "tokenEncrypted"> & {
  hasToken: boolean;
  builtin: boolean;
};

export type ConfigFile = {
  version: 1;
  settings: ClusterSettings;
  sites: StoredSite[];
};

export type ConfigView = {
  settings: ClusterSettings;
  sites: SiteView[];
};

export type ConfigStoreOptions = {
  dataDir?: string;
  env?: NodeJS.ProcessEnv;
  home?: string;
  secret?: string;
  monitorIntervalMs?: number;
};

export type SitePatch = {
  name?: unknown;
  endpoint?: unknown;
  workspace?: unknown;
  timeoutMs?: unknown;
  tlsVerify?: unknown;
  enabled?: unknown;
  token?: unknown;
  clearToken?: unknown;
};

export type ImportResult = {
  id: string;
  imported: boolean;
  source?: string;
};

const TOKEN_MAX = 8192;
const ENDPOINT_MAX = 2048;
const WORKSPACE_MAX = 1024;
const NAME_MAX = 64;
const SITE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const TIMEOUT_MIN = 1_000;
const TIMEOUT_MAX = 600_000;
const ENCRYPTION_PREFIX = "v1";
const SCRYPT_SALT = "lan-ops-cluster-master-v1";

function ensurePrivateDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // 某些文件系统不支持 chmod；不阻断启动
  }
}

function writePrivateFile(filePath: string, content: string): void {
  ensurePrivateDir(path.dirname(filePath));
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, content, { mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // ignore
  }
}

export function defaultSettings(env: NodeJS.ProcessEnv = process.env): ClusterSettings {
  const interval = env.MONITOR_INTERVAL_MS
    ? clampInt(env.MONITOR_INTERVAL_MS, 30_000, 5_000, 3_600_000)
    : 30_000;
  const statusTimeout = env.STATUS_TIMEOUT_MS
    ? clampInt(env.STATUS_TIMEOUT_MS, 8_000, 1_000, 60_000)
    : 8_000;
  return { monitorIntervalMs: interval, statusTimeoutMs: statusTimeout };
}

function validateEndpoint(value: unknown): string {
  if (typeof value !== "string") {
    throw new HttpError(400, "INVALID_ENDPOINT", "MCP Endpoint 必须是字符串");
  }
  const trimmed = value.trim();
  if (!trimmed) throw new HttpError(400, "INVALID_ENDPOINT", "MCP Endpoint 不能为空");
  if (trimmed.length > ENDPOINT_MAX) {
    throw new HttpError(400, "INVALID_ENDPOINT", `MCP Endpoint 不能超过 ${ENDPOINT_MAX} 字符`);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new HttpError(400, "INVALID_ENDPOINT", "MCP Endpoint 不是合法 URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new HttpError(400, "INVALID_ENDPOINT", "MCP Endpoint 必须以 http:// 或 https:// 开头");
  }
  if (parsed.username || parsed.password) {
    throw new HttpError(400, "INVALID_ENDPOINT", "MCP Endpoint 不能包含用户名或密码");
  }
  return trimmed;
}

function validateWorkspace(value: unknown): string {
  if (typeof value !== "string") {
    throw new HttpError(400, "INVALID_WORKSPACE", "工作区路径必须是字符串");
  }
  const trimmed = value.trim();
  if (!trimmed) throw new HttpError(400, "INVALID_WORKSPACE", "工作区路径不能为空");
  if (!trimmed.startsWith("/")) {
    throw new HttpError(400, "INVALID_WORKSPACE", "工作区路径必须是绝对路径（以 / 开头）");
  }
  if (trimmed.length > WORKSPACE_MAX) {
    throw new HttpError(400, "INVALID_WORKSPACE", `工作区路径不能超过 ${WORKSPACE_MAX} 字符`);
  }
  if (/[\u0000-\u001f]/.test(trimmed)) {
    throw new HttpError(400, "INVALID_WORKSPACE", "工作区路径包含非法控制字符");
  }
  return trimmed;
}

function validateName(value: unknown): string {
  if (typeof value !== "string") {
    throw new HttpError(400, "INVALID_NAME", "站点名称必须是字符串");
  }
  const trimmed = value.trim();
  if (!trimmed) throw new HttpError(400, "INVALID_NAME", "站点名称不能为空");
  if (trimmed.length > NAME_MAX) {
    throw new HttpError(400, "INVALID_NAME", `站点名称不能超过 ${NAME_MAX} 字符`);
  }
  return trimmed;
}

function validateToken(value: unknown): string {
  if (typeof value !== "string") {
    throw new HttpError(400, "INVALID_TOKEN", "admin token 必须是字符串");
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new HttpError(400, "INVALID_TOKEN", "admin token 不能为空");
  }
  if (trimmed.length > TOKEN_MAX) {
    throw new HttpError(400, "INVALID_TOKEN", `admin token 不能超过 ${TOKEN_MAX} 字符`);
  }
  if (/[\r\n\u0000]/.test(trimmed)) {
    throw new HttpError(400, "INVALID_TOKEN", "admin token 不能包含换行或控制字符");
  }
  return trimmed;
}

function presetById(id: string): SitePreset | undefined {
  return SITE_PRESETS.find((preset) => preset.id === id);
}

function storedSiteFromPreset(preset: SitePreset): StoredSite {
  return {
    id: preset.id,
    name: preset.name,
    endpoint: preset.endpoint,
    workspace: preset.workspace,
    timeoutMs: 120_000,
    tlsVerify: false,
    enabled: true,
    tokenEncrypted: null,
    tokenUpdatedAt: null,
    tokenSource: null,
  };
}

export class ConfigStore {
  readonly dataDir: string;
  readonly configPath: string;
  readonly env: NodeJS.ProcessEnv;
  readonly home: string;
  private readonly secretOption?: string;
  private config: ConfigFile;
  private cachedKey: Buffer | null = null;

  constructor(options: ConfigStoreOptions = {}) {
    this.dataDir = options.dataDir ?? DEFAULT_DATA_DIR;
    this.configPath = path.join(this.dataDir, "cluster.json");
    this.env = options.env ?? process.env;
    this.home = options.home ?? os.homedir();
    this.secretOption = options.secret;
    ensurePrivateDir(this.dataDir);
    const existed = fs.existsSync(this.configPath);
    this.config = existed ? this.readConfig() : this.bootstrapConfig();
    if (options.monitorIntervalMs) {
      this.config.settings.monitorIntervalMs = clampInt(
        options.monitorIntervalMs,
        30_000,
        1_000,
        3_600_000
      );
    }
    this.persist();
  }

  private bootstrapConfig(): ConfigFile {
    const config: ConfigFile = {
      version: 1,
      settings: defaultSettings(this.env),
      sites: SITE_PRESETS.map(storedSiteFromPreset),
    };
    this.config = config;
    this.autoImportLocalTokens();
    return config;
  }

  private readConfig(): ConfigFile {
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(this.configPath, "utf8"));
    } catch {
      throw new Error(`无法读取配置文件 ${this.configPath}`);
    }
    if (!isPlainObject(parsed) || !Array.isArray(parsed.sites)) {
      throw new Error(`配置文件格式不正确：${this.configPath}`);
    }
    const settingsRaw = isPlainObject(parsed.settings) ? parsed.settings : {};
    const settings: ClusterSettings = {
      monitorIntervalMs: clampInt(settingsRaw.monitorIntervalMs, 30_000, 5_000, 3_600_000),
      statusTimeoutMs: clampInt(settingsRaw.statusTimeoutMs, 8_000, 1_000, 60_000),
    };
    const sites: StoredSite[] = [];
    for (const preset of SITE_PRESETS) {
      const existing = parsed.sites.find(
        (item): item is Record<string, unknown> => isPlainObject(item) && item.id === preset.id
      );
      if (!existing) {
        sites.push(storedSiteFromPreset(preset));
        continue;
      }
      const base = storedSiteFromPreset(preset);
      sites.push({
        id: preset.id,
        name: typeof existing.name === "string" && existing.name.trim() ? existing.name.trim() : base.name,
        endpoint: safeEndpoint(existing.endpoint, base.endpoint),
        workspace: safeWorkspace(existing.workspace, base.workspace),
        timeoutMs: clampInt(existing.timeoutMs, base.timeoutMs, TIMEOUT_MIN, TIMEOUT_MAX),
        tlsVerify: typeof existing.tlsVerify === "boolean" ? existing.tlsVerify : base.tlsVerify,
        enabled: typeof existing.enabled === "boolean" ? existing.enabled : base.enabled,
        tokenEncrypted:
          typeof existing.tokenEncrypted === "string" && existing.tokenEncrypted ? existing.tokenEncrypted : null,
        tokenUpdatedAt:
          typeof existing.tokenUpdatedAt === "number" && Number.isFinite(existing.tokenUpdatedAt)
            ? existing.tokenUpdatedAt
            : null,
        tokenSource: typeof existing.tokenSource === "string" ? existing.tokenSource : null,
      });
    }
    const presetIds = new Set(SITE_PRESETS.map((preset) => preset.id));
    for (const raw of parsed.sites) {
      if (!isPlainObject(raw) || typeof raw.id !== "string") continue;
      const id = raw.id;
      if (presetIds.has(id) || !SITE_ID_PATTERN.test(id)) continue;
      if (sites.some((site) => site.id === id)) continue;
      try {
        sites.push({
          id,
          name: validateName(raw.name),
          endpoint: validateEndpoint(raw.endpoint),
          workspace: validateWorkspace(raw.workspace),
          timeoutMs: clampInt(raw.timeoutMs, 120_000, TIMEOUT_MIN, TIMEOUT_MAX),
          tlsVerify: raw.tlsVerify === true,
          enabled: raw.enabled !== false,
          tokenEncrypted:
            typeof raw.tokenEncrypted === "string" && raw.tokenEncrypted
              ? raw.tokenEncrypted
              : null,
          tokenUpdatedAt:
            typeof raw.tokenUpdatedAt === "number" && Number.isFinite(raw.tokenUpdatedAt)
              ? raw.tokenUpdatedAt
              : null,
          tokenSource: typeof raw.tokenSource === "string" ? raw.tokenSource : null,
        });
      } catch {
        // 跳过无法解析的自定义节点，保留其余配置
      }
    }
    return { version: 1, settings, sites };
  }

  private masterKey(): Buffer {
    if (this.cachedKey) return this.cachedKey;
    const secret = this.secretOption || this.env.LAN_OPS_CLUSTER_SECRET || "";
    if (secret.trim()) {
      this.cachedKey = crypto.scryptSync(secret.trim(), SCRYPT_SALT, 32);
      return this.cachedKey;
    }
    const keyPath = path.join(this.dataDir, "master.key");
    if (fs.existsSync(keyPath)) {
      const raw = fs.readFileSync(keyPath, "utf8").trim();
      const decoded = Buffer.from(raw, "base64");
      if (decoded.length !== 32) {
        throw new Error(`主密钥文件损坏：${keyPath}`);
      }
      this.cachedKey = decoded;
      return this.cachedKey;
    }
    const generated = crypto.randomBytes(32);
    writePrivateFile(keyPath, generated.toString("base64"));
    this.cachedKey = generated;
    return this.cachedKey;
  }

  private encryptToken(token: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.masterKey(), iv);
    const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [
      ENCRYPTION_PREFIX,
      iv.toString("base64"),
      tag.toString("base64"),
      ciphertext.toString("base64"),
    ].join(".");
  }

  private decryptToken(encrypted: string): string {
    const parts = encrypted.split(".");
    if (parts.length !== 4 || parts[0] !== ENCRYPTION_PREFIX) {
      throw new Error("Token 密文格式不正确，请重新配置");
    }
    try {
      const iv = Buffer.from(parts[1], "base64");
      const tag = Buffer.from(parts[2], "base64");
      const ciphertext = Buffer.from(parts[3], "base64");
      const decipher = crypto.createDecipheriv("aes-256-gcm", this.masterKey(), iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    } catch {
      throw new Error("Token 密文无法解密（主密钥可能已变更），请重新配置");
    }
  }

  private persist(): void {
    writePrivateFile(this.configPath, `${JSON.stringify(this.config, null, 2)}\n`);
  }

  private localTokenForSite(preset: SitePreset): { token: string; source: string } | null {
    const envToken = (this.env[preset.tokenEnv] ?? "").trim();
    if (envToken) {
      return { token: envToken, source: `env:${preset.tokenEnv}` };
    }
    const filePath = path.join(this.home, preset.tokenFile);
    if (fs.existsSync(filePath)) {
      try {
        const fileToken = fs.readFileSync(filePath, "utf8").trim();
        if (fileToken) {
          return { token: fileToken, source: `file:~/${preset.tokenFile}` };
        }
      } catch {
        // 读取失败时继续尝试其他来源
      }
    }
    if (preset.bashrcTokenVar) {
      const bashrc = path.join(this.home, ".bashrc");
      if (fs.existsSync(bashrc)) {
        try {
          const prefix = `export ${preset.bashrcTokenVar}=`;
          for (const line of fs.readFileSync(bashrc, "utf8").split(/\r?\n/)) {
            const trimmed = line.trim();
            if (trimmed.startsWith(prefix)) {
              const value = trimmed.slice(prefix.length).trim().replace(/^['"]|['"]$/g, "");
              if (value) {
                return { token: value, source: `file:~/.bashrc (${preset.bashrcTokenVar})` };
              }
            }
          }
        } catch {
          // ignore
        }
      }
    }
    return null;
  }

  private autoImportLocalTokens(): void {
    for (const site of this.config.sites) {
      if (site.tokenEncrypted) continue;
      const preset = presetById(site.id);
      if (!preset) continue;
      const found = this.localTokenForSite(preset);
      if (!found) continue;
      site.tokenEncrypted = this.encryptToken(found.token);
      site.tokenUpdatedAt = Date.now();
      site.tokenSource = found.source;
    }
  }

  getSettings(): ClusterSettings {
    return { ...this.config.settings };
  }

  getSite(id: string): StoredSite {
    const site = this.config.sites.find((item) => item.id === id);
    if (!site) throw new HttpError(404, "SITE_NOT_FOUND", `未知站点：${id}`);
    return structuredClone(site);
  }

  getToken(id: string): string {
    const site = this.config.sites.find((item) => item.id === id);
    if (!site) throw new HttpError(404, "SITE_NOT_FOUND", `未知站点：${id}`);
    if (!site.tokenEncrypted) return "";
    return this.decryptToken(site.tokenEncrypted);
  }

  /** 供其它本地配置模块（如 DeepAgent 凭证）复用同一主密钥加密。 */
  encryptSecret(plain: string): string {
    return this.encryptToken(plain);
  }

  decryptSecret(encrypted: string): string {
    return this.decryptToken(encrypted);
  }

  toView(): ConfigView {
    return {
      settings: this.getSettings(),
      sites: this.config.sites.map((site) => {
        const { tokenEncrypted, ...rest } = site;
        return {
          ...rest,
          hasToken: Boolean(tokenEncrypted),
          builtin: Boolean(presetById(site.id)),
        };
      }),
    };
  }

  addSite(input: unknown): SiteView {
    if (!isPlainObject(input)) {
      throw new HttpError(400, "INVALID_SITE", "站点配置必须是对象");
    }
    let id = typeof input.id === "string" ? input.id.trim() : "";
    if (id) {
      if (!SITE_ID_PATTERN.test(id)) {
        throw new HttpError(
          400,
          "INVALID_SITE_ID",
          "节点 ID 只能包含字母、数字、下划线和连字符，且以字母或数字开头（最长 32 字符）"
        );
      }
      if (this.config.sites.some((site) => site.id === id)) {
        throw new HttpError(409, "SITE_EXISTS", `节点 ID 已存在：${id}`);
      }
    } else {
      do {
        id = `node-${crypto.randomBytes(3).toString("hex")}`;
      } while (this.config.sites.some((site) => site.id === id));
    }
    const name =
      input.name === undefined || input.name === ""
        ? validateName(`节点 ${id}`)
        : validateName(input.name);
    const endpoint = validateEndpoint(input.endpoint);
    const workspace = validateWorkspace(input.workspace);
    let timeoutMs = 120_000;
    if (input.timeoutMs !== undefined) {
      if (typeof input.timeoutMs !== "number" || !Number.isFinite(input.timeoutMs)) {
        throw new HttpError(400, "INVALID_TIMEOUT", "超时时间必须是数字（毫秒）");
      }
      timeoutMs = clampInt(input.timeoutMs, 120_000, TIMEOUT_MIN, TIMEOUT_MAX);
    }
    if (input.tlsVerify !== undefined && typeof input.tlsVerify !== "boolean") {
      throw new HttpError(400, "INVALID_TLS", "TLS 校验开关必须是布尔值");
    }
    if (input.enabled !== undefined && typeof input.enabled !== "boolean") {
      throw new HttpError(400, "INVALID_ENABLED", "启用开关必须是布尔值");
    }
    if (input.token === undefined || input.token === null || input.token === "") {
      throw new HttpError(400, "INVALID_TOKEN", "admin token 不能为空");
    }
    const token = validateToken(input.token);
    const site: StoredSite = {
      id,
      name,
      endpoint,
      workspace,
      timeoutMs,
      tlsVerify: input.tlsVerify === true,
      enabled: input.enabled !== false,
      tokenEncrypted: this.encryptToken(token),
      tokenUpdatedAt: Date.now(),
      tokenSource: "manual",
    };
    this.config.sites.push(site);
    this.persist();
    return this.toView().sites.find((item) => item.id === id)!;
  }

  deleteSite(id: string): void {
    const index = this.config.sites.findIndex((site) => site.id === id);
    if (index < 0) throw new HttpError(404, "SITE_NOT_FOUND", `未知站点：${id}`);
    if (presetById(id)) {
      throw new HttpError(400, "BUILTIN_SITE", "预设站点不可删除，可改为停用");
    }
    this.config.sites.splice(index, 1);
    this.persist();
  }

  private applyPatch(site: StoredSite, patch: unknown): StoredSite {
    if (!isPlainObject(patch)) {
      throw new HttpError(400, "INVALID_SITE", "站点配置必须是对象");
    }
    const input = patch as SitePatch;
    const next: StoredSite = { ...site };
    if (input.name !== undefined) next.name = validateName(input.name);
    if (input.endpoint !== undefined) next.endpoint = validateEndpoint(input.endpoint);
    if (input.workspace !== undefined) next.workspace = validateWorkspace(input.workspace);
    if (input.timeoutMs !== undefined) {
      if (typeof input.timeoutMs !== "number" || !Number.isFinite(input.timeoutMs)) {
        throw new HttpError(400, "INVALID_TIMEOUT", "超时时间必须是数字（毫秒）");
      }
      next.timeoutMs = clampInt(input.timeoutMs, 120_000, TIMEOUT_MIN, TIMEOUT_MAX);
    }
    if (input.tlsVerify !== undefined) {
      if (typeof input.tlsVerify !== "boolean") {
        throw new HttpError(400, "INVALID_TLS", "TLS 校验开关必须是布尔值");
      }
      next.tlsVerify = input.tlsVerify;
    }
    if (input.enabled !== undefined) {
      if (typeof input.enabled !== "boolean") {
        throw new HttpError(400, "INVALID_ENABLED", "启用开关必须是布尔值");
      }
      next.enabled = input.enabled;
    }
    if (input.clearToken === true) {
      next.tokenEncrypted = null;
      next.tokenUpdatedAt = Date.now();
      next.tokenSource = null;
    } else if (typeof input.token === "string" && input.token.trim() !== "") {
      const token = validateToken(input.token);
      next.tokenEncrypted = this.encryptToken(token);
      next.tokenUpdatedAt = Date.now();
      next.tokenSource = "manual";
    }
    return next;
  }

  updateSite(id: string, patch: unknown): SiteView {
    const index = this.config.sites.findIndex((item) => item.id === id);
    if (index < 0) throw new HttpError(404, "SITE_NOT_FOUND", `未知站点：${id}`);
    const nextSite = this.applyPatch(this.config.sites[index], patch);
    this.config.sites[index] = nextSite;
    this.persist();
    return this.toView().sites.find((item) => item.id === id)!;
  }

  updateAll(body: { settings?: unknown; sites?: unknown }): ConfigView {
    if (!isPlainObject(body)) {
      throw new HttpError(400, "INVALID_CONFIG", "配置必须是对象");
    }
    const nextConfig = structuredClone(this.config);
    if (body.settings !== undefined) {
      const settings = this.validateSettingsPatch(nextConfig.settings, body.settings);
      nextConfig.settings = settings;
    }
    if (body.sites !== undefined) {
      if (!Array.isArray(body.sites)) {
        throw new HttpError(400, "INVALID_CONFIG", "sites 必须是数组");
      }
      for (const rawPatch of body.sites) {
        if (!isPlainObject(rawPatch) || typeof rawPatch.id !== "string") {
          throw new HttpError(400, "INVALID_CONFIG", "每个站点配置都必须带 id");
        }
        const index = nextConfig.sites.findIndex((item) => item.id === rawPatch.id);
        if (index < 0) {
          throw new HttpError(400, "INVALID_CONFIG", `未知站点：${rawPatch.id}`);
        }
        nextConfig.sites[index] = this.applyPatch(nextConfig.sites[index], rawPatch);
      }
    }
    this.config = nextConfig;
    this.persist();
    return this.toView();
  }

  private validateSettingsPatch(base: ClusterSettings, patch: unknown): ClusterSettings {
    if (!isPlainObject(patch)) {
      throw new HttpError(400, "INVALID_SETTINGS", "settings 必须是对象");
    }
    const next = { ...base };
    if (patch.monitorIntervalMs !== undefined) {
      if (typeof patch.monitorIntervalMs !== "number" || !Number.isFinite(patch.monitorIntervalMs)) {
        throw new HttpError(400, "INVALID_SETTINGS", "巡检间隔必须是数字");
      }
      next.monitorIntervalMs = clampInt(patch.monitorIntervalMs, 30_000, 5_000, 3_600_000);
    }
    if (patch.statusTimeoutMs !== undefined) {
      if (typeof patch.statusTimeoutMs !== "number" || !Number.isFinite(patch.statusTimeoutMs)) {
        throw new HttpError(400, "INVALID_SETTINGS", "状态探测超时必须是数字");
      }
      next.statusTimeoutMs = clampInt(patch.statusTimeoutMs, 8_000, 1_000, 60_000);
    }
    return next;
  }

  importLocalTokens(options: { ids?: unknown; overwrite?: unknown } = {}): ImportResult[] {
    const requestedIds =
      Array.isArray(options.ids) && options.ids.length > 0
        ? options.ids.map((value) => String(value))
        : this.config.sites.map((site) => site.id);
    const overwrite = options.overwrite === true;
    const results: ImportResult[] = [];
    for (const id of requestedIds) {
      const index = this.config.sites.findIndex((item) => item.id === id);
      if (index < 0) {
        throw new HttpError(404, "SITE_NOT_FOUND", `未知站点：${id}`);
      }
      const site = this.config.sites[index];
      const preset = presetById(site.id);
      if (!preset) {
        results.push({ id, imported: false });
        continue;
      }
      if (site.tokenEncrypted && !overwrite) {
        results.push({ id, imported: false, source: site.tokenSource ?? undefined });
        continue;
      }
      const found = this.localTokenForSite(preset);
      if (!found) {
        results.push({ id, imported: false });
        continue;
      }
      site.tokenEncrypted = this.encryptToken(found.token);
      site.tokenUpdatedAt = Date.now();
      site.tokenSource = found.source;
      results.push({ id, imported: true, source: found.source });
    }
    this.persist();
    return results;
  }
}

function safeEndpoint(value: unknown, fallback: string): string {
  try {
    return validateEndpoint(value);
  } catch {
    return fallback;
  }
}

function safeWorkspace(value: unknown, fallback: string): string {
  try {
    return validateWorkspace(value);
  } catch {
    return fallback;
  }
}
