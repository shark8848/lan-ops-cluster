import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type AdminAuthOptions = {
  dataDir: string;
  env?: NodeJS.ProcessEnv;
};

export type AdminAuthSource = "env" | "file" | "generated";

/**
 * 管理员 Token：与 LAN Agent 一致，安装/首次启动时生成 data/admin-token（0600）。
 * 可用 LAN_OPS_ADMIN_TOKEN（或 LAN_OPS_CLUSTER_ADMIN_TOKEN）覆盖；接口只接受 Bearer Token。
 */
export class AdminAuth {
  readonly token: string;
  readonly filePath: string;
  readonly source: AdminAuthSource;

  constructor(options: AdminAuthOptions) {
    const env = options.env ?? process.env;
    this.filePath = path.join(options.dataDir, "admin-token");
    const fromEnv = (env.LAN_OPS_ADMIN_TOKEN ?? env.LAN_OPS_CLUSTER_ADMIN_TOKEN ?? "").trim();
    if (fromEnv) {
      validateAdminToken(fromEnv);
      this.token = fromEnv;
      this.source = "env";
      return;
    }
    fs.mkdirSync(options.dataDir, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(options.dataDir, 0o700);
    } catch {
      // ignore
    }
    if (fs.existsSync(this.filePath)) {
      const existing = fs.readFileSync(this.filePath, "utf8").trim();
      if (!existing) {
        throw new Error(`管理员 Token 文件为空：${this.filePath}`);
      }
      validateAdminToken(existing);
      this.token = existing;
      this.source = "file";
      return;
    }
    const generated = crypto.randomBytes(32).toString("base64url");
    const tmpPath = `${this.filePath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmpPath, `${generated}\n`, { mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
    try {
      fs.chmodSync(this.filePath, 0o600);
    } catch {
      // ignore
    }
    this.token = generated;
    this.source = "generated";
  }

  verify(candidate: unknown): boolean {
    if (typeof candidate !== "string" || candidate.length === 0) return false;
    const digestA = crypto.createHash("sha256").update(candidate).digest();
    const digestB = crypto.createHash("sha256").update(this.token).digest();
    return crypto.timingSafeEqual(digestA, digestB);
  }

  extractBearer(authorizationHeader: string | string[] | undefined): string | null {
    const raw = Array.isArray(authorizationHeader) ? authorizationHeader[0] : authorizationHeader;
    if (typeof raw !== "string") return null;
    const match = /^Bearer\s+(.+)$/i.exec(raw.trim());
    if (!match) return null;
    const token = match[1].trim();
    return token || null;
  }
}

function validateAdminToken(token: string): void {
  if (token.length > 8_192) {
    throw new Error("管理员 Token 过长");
  }
  if (/[\r\n\u0000]/.test(token)) {
    throw new Error("管理员 Token 不能包含换行或控制字符");
  }
}
