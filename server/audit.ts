import fs from "node:fs";
import path from "node:path";
import { clampInt } from "./util.ts";

export type AuditEntry = {
  at: number;
  siteId: string | null;
  action: string;
  detail: string;
  ok: boolean;
};

const MAX_MEMORY_ENTRIES = 300;

export class AuditLog {
  readonly filePath: string;
  private entries: AuditEntry[] = [];

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, "audit.jsonl");
    this.load();
  }

  private load(): void {
    if (!fs.existsSync(this.filePath)) return;
    try {
      const lines = fs.readFileSync(this.filePath, "utf8").split("\n").filter(Boolean);
      const recent = lines.slice(-MAX_MEMORY_ENTRIES);
      for (const line of recent) {
        try {
          const parsed = JSON.parse(line) as AuditEntry;
          if (typeof parsed.at === "number" && typeof parsed.action === "string") {
            this.entries.push({
              at: parsed.at,
              siteId: typeof parsed.siteId === "string" ? parsed.siteId : null,
              action: parsed.action,
              detail: typeof parsed.detail === "string" ? parsed.detail : "",
              ok: parsed.ok !== false,
            });
          }
        } catch {
          // 忽略单行损坏
        }
      }
    } catch {
      // 忽略审计文件读取失败
    }
  }

  record(entry: Omit<AuditEntry, "at"> & { at?: number }): AuditEntry {
    const full: AuditEntry = {
      at: entry.at ?? Date.now(),
      siteId: entry.siteId ?? null,
      action: entry.action,
      detail: entry.detail ?? "",
      ok: entry.ok !== false,
    };
    this.entries.push(full);
    if (this.entries.length > MAX_MEMORY_ENTRIES) {
      this.entries.splice(0, this.entries.length - MAX_MEMORY_ENTRIES);
    }
    try {
      fs.appendFileSync(this.filePath, `${JSON.stringify(full)}\n`, { mode: 0o600 });
    } catch {
      // 审计落盘失败不阻断业务
    }
    return full;
  }

  list(limit = 100): AuditEntry[] {
    const count = clampInt(limit, 100, 1, 500);
    return this.entries.slice(-count).reverse();
  }
}
