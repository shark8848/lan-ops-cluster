import fs from "node:fs";

const token = (
  process.env.LAN_OPS_ADMIN_TOKEN ||
  process.env.LAN_OPS_CLUSTER_ADMIN_TOKEN ||
  (() => {
    try {
      return fs.readFileSync("/app/data/admin-token", "utf8").trim();
    } catch {
      return "";
    }
  })()
).trim();
const port = process.env.PORT || "5195";

try {
  const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(3500),
  });
  process.exit(response.ok ? 0 : 1);
} catch {
  process.exit(1);
}
