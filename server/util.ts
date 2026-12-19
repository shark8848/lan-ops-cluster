import type { IncomingMessage } from "node:http";

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function asNonEmptyString(value: unknown, field: string, max = 2048): string {
  if (typeof value !== "string") {
    throw new HttpError(400, "INVALID_ARGUMENT", `${field} 必须是字符串`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new HttpError(400, "INVALID_ARGUMENT", `${field} 不能为空`);
  }
  if (trimmed.length > max) {
    throw new HttpError(400, "INVALID_ARGUMENT", `${field} 不能超过 ${max} 字符`);
  }
  return trimmed;
}

export function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(numeric)));
}

export function redactSecrets(message: string, secrets: Array<string | null | undefined>): string {
  let result = message;
  for (const secret of secrets) {
    if (secret && secret.length >= 4) {
      result = result.replaceAll(secret, "***");
    }
  }
  return result;
}

/** 只保留参数键名与体积，不把 token / 文件内容 / 命令原文写进审计。 */
export function summarizeArguments(args: unknown): string {
  if (!isPlainObject(args)) return "{}";
  const parts: string[] = [];
  for (const [key, value] of Object.entries(args)) {
    if (/(token|secret|password|authorization|api[_-]?key)/i.test(key)) {
      parts.push(`${key}=<redacted>`);
    } else if (/(base64|content)$/i.test(key) && typeof value === "string") {
      parts.push(`${key}=<${value.length} chars>`);
    } else if (/^(command|argv)$/i.test(key)) {
      const length = typeof value === "string" ? value.length : JSON.stringify(value ?? "").length;
      parts.push(`${key}=<${length} chars>`);
    } else if (typeof value === "string") {
      parts.push(`${key}=${value.length > 48 ? `<${value.length} chars>` : value}`);
    } else if (typeof value === "number" || typeof value === "boolean" || value === null) {
      parts.push(`${key}=${String(value)}`);
    } else {
      parts.push(`${key}=<${Array.isArray(value) ? "array" : "object"}>`);
    }
  }
  return `{${parts.join(", ")}}`;
}

export function readRequestBody(req: IncomingMessage, limitBytes = 4 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > limitBytes) {
        fail(new HttpError(413, "PAYLOAD_TOO_LARGE", `请求体不能超过 ${limitBytes} 字节`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on("error", (error) => fail(error));
  });
}

export async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const raw = await readRequestBody(req);
  if (raw.length === 0) return {};
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    throw new HttpError(400, "INVALID_JSON", "请求体不是合法 JSON");
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function trimError(error: unknown, max = 500): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.length > max ? `${message.slice(0, max)}…` : message;
}
