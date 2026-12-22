const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const LOCAL_MODE =
  window.__LAN_OPS_LOCAL__ === true ||
  Boolean(window.LanOpsNative) ||
  location.protocol === "file:";

const MUTATING_TOOLS = new Set([
  "run_command",
  "write_file",
  "cancel_job",
  "stage_release",
  "activate_release",
]);

const ACTIVE_JOB_STATUSES = new Set(["queued", "running", "pending", "started", "created"]);

const SITE_TABS = [
  ["overview", "概览"],
  ["command", "命令"],
  ["files", "文件"],
  ["jobs", "任务"],
  ["tools", "工具"],
  ["config", "配置"],
];

const BATCH_PRESETS = [
  { label: "主机概览", command: "hostname; id -un; uptime; pwd" },
  { label: "容器状态", command: "docker ps --format '{{.Names}}\\t{{.Image}}\\t{{.Status}}' | head -40" },
  { label: "磁盘空间", command: "df -h /" },
  { label: "负载与内存", command: "cat /proc/loadavg; free -h 2>/dev/null | head -3" },
];

const ICON_PATHS = {
  refresh: '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>',
  play: '<path d="M7 4l14 8-14 8V4z"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6z"/><path d="M14 2v6h6"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  alert: '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  server: '<rect x="2" y="3" width="20" height="7" rx="2"/><rect x="2" y="14" width="20" height="7" rx="2"/><path d="M6 6.5h.01M6 17.5h.01"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  terminal: '<path d="M4 17l6-5-6-5"/><path d="M12 19h8"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>',
  swap: '<path d="M7 16l-4-4 4-4"/><path d="M3 12h18"/><path d="M17 8l4 4-4 4"/>',
};

function icon(name, size = 17) {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ""}</svg>`;
}

const state = {
  token: null,
  peer: null,
  snapshot: null,
  view: "overview",
  loading: false,
  sseAbort: null,
  sseReconnectTimer: null,
  site: null,
  tasks: {
    loading: false,
    fetchedAt: null,
    jobs: [],
    sites: [],
    totalActive: 0,
    totalHistory: 0,
    error: null,
    filter: "all",
    siteId: "all",
    search: "",
    auto: true,
    pollTimer: null,
  },
  batch: {
    jobs: [],
    activeId: null,
    pollTimer: null,
    pollTarget: null,
    loading: false,
  },
  audit: { entries: [], loading: false, loaded: false },
  sheet: {
    kind: null,
    resolver: null,
    job: null,
  },
  agent: {
    loaded: false,
    loading: false,
    config: null,
    tab: "chat",
    remote: null,
    testResult: null,
    syncResult: null,
    busy: false,
    chat: {
      threadId: "",
      messages: [],
      streaming: false,
      abort: null,
      workMode: "",
      pendingApproval: null,
      nextId: 1,
    },
    sessions: { loading: false, loaded: false, items: [], error: null },
  },
};

/* ---------- utilities ---------- */

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      case "'":
        return "&#39;";
      default:
        return ch;
    }
  });
}

function fmtMs(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${Math.round(value)} ms`;
}

function fmtBytes(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let n = value;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${n >= 10 || i === 0 ? n.toFixed(0) : n.toFixed(1)} ${units[i]}`;
}

function fmtTime(ts) {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString("zh-CN", { hour12: false, hour: "2-digit", minute: "2-digit" });
}

function fmtDateTime(ts) {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function fmtIso(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fmtRelative(ts) {
  if (!ts) return "尚未巡检";
  const diff = Math.max(0, Date.now() - ts);
  const sec = Math.round(diff / 1000);
  if (sec < 5) return "刚刚";
  if (sec < 60) return `${sec} 秒前`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} 分钟前`;
  return `${Math.round(min / 60)} 小时前`;
}

function fmtDuration(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60000)} 分 ${Math.round((ms % 60000) / 1000)} 秒`;
}

function fmtLoad(status) {
  const arr = Array.isArray(status?.load_average) ? status.load_average : [];
  const values = arr.filter((v) => typeof v === "number" && Number.isFinite(v)).slice(0, 3);
  return values.length ? values.map((v) => v.toFixed(2)).join(" / ") : "—";
}

function jobCreatedMs(job) {
  const created = job?.created;
  if (typeof created !== "number" || !Number.isFinite(created)) return 0;
  return created < 1e12 ? created * 1000 : created;
}

function fmtCreated(created) {
  const ms = jobCreatedMs({ created });
  return ms ? fmtDateTime(ms) : "—";
}

function statusOf(site) {
  if (!site) return "disabled";
  if (!site.enabled) return "disabled";
  if (site.runtime?.online) return "online";
  if (site.runtime?.lastCheckAt) return "offline";
  return "pending";
}

function statusLabel(status) {
  if (status === "online") return "在线";
  if (status === "offline") return "离线";
  if (status === "disabled") return "已停用";
  return "待巡检";
}

function statusPill(site) {
  const st = statusOf(site);
  const cls = st === "online" ? "online" : st === "offline" ? "offline" : st === "pending" ? "pending" : "muted";
  return `<span class="pill ${cls}"><span class="status-dot ${st}"></span>${statusLabel(st)}</span>`;
}

function siteById(id) {
  return state.snapshot?.sites?.find((site) => site.id === id) || null;
}

function isActiveJobStatus(status) {
  return ACTIVE_JOB_STATUSES.has(String(status ?? "").toLowerCase());
}

function jobStatusClass(status) {
  const value = String(status ?? "").toLowerCase();
  if (["succeeded", "success", "done", "completed"].includes(value)) return "online";
  if (["failed", "error", "timeout", "cancelled", "canceled"].includes(value)) return "offline";
  if (["queued", "running", "pending", "started", "created"].includes(value)) return "pending";
  return "muted";
}

function jobStatusPill(status) {
  return `<span class="pill ${jobStatusClass(status)}">${esc(String(status ?? "unknown"))}</span>`;
}

function tokenStateText(site) {
  if (!site.hasToken) return "未配置 admin token";
  const parts = ["已配置"];
  if (site.tokenSource) parts.push(`来源 ${site.tokenSource}`);
  if (site.tokenUpdatedAt) parts.push(`更新于 ${fmtDateTime(site.tokenUpdatedAt)}`);
  return parts.join(" · ");
}

function joinPosix(base, name) {
  if (!base || base === "/") return `/${name}`;
  return `${base.replace(/\/+$/, "")}/${name}`;
}

function parentPosix(target) {
  const normalized = target.replace(/\/+$/, "");
  const index = normalized.lastIndexOf("/");
  if (index <= 0) return "/";
  return normalized.slice(0, index) || "/";
}

function isUnderWorkspace(target, workspace) {
  const ws = workspace.replace(/\/+$/, "");
  return target === workspace || target === ws || target.startsWith(`${ws}/`);
}

function normalizeFileEntries(result) {
  let list = null;
  if (Array.isArray(result)) list = result;
  else if (result && Array.isArray(result.entries)) list = result.entries;
  if (!list) return null;
  return list
    .map((item) => {
      if (typeof item === "string") return { name: item, directory: false, symlink: false };
      if (item && typeof item === "object" && typeof item.name === "string") {
        return {
          name: item.name,
          directory:
            item.directory === true || item.isDirectory === true || item.type === "directory",
          symlink: item.symlink === true || item.isSymlink === true,
        };
      }
      return null;
    })
    .filter(Boolean);
}

function fileContentFromResult(result) {
  if (typeof result === "string") return { text: result, meta: "" };
  if (result && typeof result === "object") {
    const text =
      typeof result.content === "string"
        ? result.content
        : typeof result.text === "string"
          ? result.text
          : typeof result.data === "string"
            ? result.data
            : null;
    if (text !== null) {
      const meta =
        result.truncated === true
          ? "已截断"
          : typeof result.size === "number"
            ? `${result.size} bytes`
            : "";
      return { text, meta };
    }
    return { text: JSON.stringify(result, null, 2), meta: "" };
  }
  return { text: String(result ?? ""), meta: "" };
}

function defaultArgsFor(tool, site) {
  const ws = site.workspace;
  switch (tool) {
    case "system_status":
    case "list_jobs":
      return {};
    case "list_files":
      return { path: ws };
    case "read_file":
      return { path: joinPosix(ws, "README.md"), offset: 0, limit: 65536 };
    case "get_job":
    case "cancel_job":
      return { job_id: "" };
    case "run_command":
      return { argv: ["bash", "-lc", "hostname"], cwd: ws, timeout: 60 };
    case "write_file":
      return { path: joinPosix(ws, "new-file.txt"), content: "" };
    default:
      return {};
  }
}

function sparklineSvg(history) {
  const samples = (Array.isArray(history) ? history : []).slice(-30);
  if (samples.length < 2) return "";
  const values = samples.map((sample) => (sample.ok ? sample.latencyMs || 0 : 0));
  const max = Math.max(...values, 1);
  const w = 96;
  const h = 28;
  const points = values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * (w - 4) + 2;
      const y = h - 3 - (value / max) * (h - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${points}" fill="none" stroke="#147d68" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

/* ---------- api / toast / sheets ---------- */

function showToast(message, type = "") {
  const stack = $("#toastStack");
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  stack.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

async function api(path, options = {}) {
  const init = {
    method: options.method || "GET",
    headers: {},
    credentials: "omit",
    cache: "no-store",
  };
  if (state.token) init.headers.Authorization = `Bearer ${state.token}`;
  if (options.body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(options.body);
  }
  let response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new Error("无法连接控制台，请检查网络或服务器地址");
  }
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`服务响应异常（HTTP ${response.status}）`);
  }
  if (response.status === 401) {
    handleUnauthorized();
    const error = new Error(payload?.error?.message || "管理员授权已失效，请重新登录。");
    error.status = 401;
    throw error;
  }
  if (!response.ok || !payload || payload.ok !== true) {
    const error = new Error(payload?.error?.message || `请求失败（HTTP ${response.status}）`);
    error.code = payload?.error?.code || "ERROR";
    error.status = response.status;
    throw error;
  }
  return payload.data;
}

function openSheet({ title, bodyHtml, actionsHtml = "", kind = "info" }) {
  if (state.sheet.job?.timer) {
    clearTimeout(state.sheet.job.timer);
    state.sheet.job.timer = null;
  }
  const sheet = $("#sheet");
  $("#sheetTitle").textContent = title;
  $("#sheetBody").innerHTML = bodyHtml;
  $("#sheetActions").innerHTML = actionsHtml;
  sheet.dataset.kind = kind;
  sheet.hidden = false;
}

function closeSheet(result) {
  const sheet = $("#sheet");
  if (sheet.hidden) return;
  if (state.sheet.job?.timer) {
    clearTimeout(state.sheet.job.timer);
    state.sheet.job.timer = null;
  }
  state.sheet.job = null;
  sheet.hidden = true;
  delete sheet.dataset.kind;
  const resolver = state.sheet.resolver;
  state.sheet.resolver = null;
  if (resolver) resolver(result);
}

function confirmSheet({
  title,
  message,
  detail = "",
  confirmText = "确认",
  cancelText = "取消",
  danger = false,
}) {
  return new Promise((resolve) => {
    state.sheet.resolver = resolve;
    openSheet({
      title,
      kind: "confirm",
      bodyHtml: `<p style="margin:0 0 8px">${esc(message)}</p>${
        detail ? `<pre class="console light" style="max-height:160px">${esc(detail)}</pre>` : ""
      }`,
      actionsHtml: `
        <button class="btn secondary" type="button" data-sheet-close>${esc(cancelText)}</button>
        <button class="btn ${danger ? "danger" : "primary"}" type="button" data-sheet-ok>${esc(confirmText)}</button>
      `,
    });
  });
}

/* ---------- auth / sse ---------- */

function showLoginError(message) {
  const el = $("#loginError");
  if (!el) return;
  el.textContent = message || "";
  el.hidden = !message;
}

function renderLogin(message = "") {
  document.body.classList.add("is-login");
  $("#loginScreen").hidden = false;
  $("#app").hidden = true;
  closeOverlay();
  closeSheet(false);
  showLoginError(message);
  setTimeout(() => $("#loginToken")?.focus(), 30);
}

async function submitLogin() {
  const input = $("#loginToken");
  const button = $("#loginSubmit");
  const token = input?.value.trim() || "";
  if (!token) {
    showLoginError("请输入管理员 Token");
    return;
  }
  button.disabled = true;
  button.textContent = "验证中…";
  showLoginError("");
  try {
    const response = await fetch("/api/admin/session", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      credentials: "omit",
      cache: "no-store",
    });
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok || !payload?.ok) {
      showLoginError(
        payload?.error?.message ||
          (response.status === 401 ? "管理员 Token 无效" : `验证失败（HTTP ${response.status}）`)
      );
      return;
    }
    state.token = token;
    state.peer = payload.data?.peer_ip || null;
    input.value = "";
    await enterConsole();
  } catch {
    showLoginError("无法连接控制台，请检查网络或服务器地址");
  } finally {
    button.disabled = false;
    button.textContent = "进入控制台";
  }
}

async function enterConsole() {
  document.body.classList.remove("is-login");
  $("#loginScreen").hidden = true;
  $("#app").hidden = false;
  setTab("overview", { force: true });
  try {
    const snapshot = await api("/api/overview");
    applySnapshot(snapshot);
  } catch (error) {
    if (error.status === 401) return;
    $("#view").innerHTML = `<div class="notice error">加载失败：${esc(error.message)}</div>`;
  }
  connectSse();
}

function stopAllTimers() {
  if (state.tasks.pollTimer) clearTimeout(state.tasks.pollTimer);
  state.tasks.pollTimer = null;
  if (state.batch.pollTimer) clearTimeout(state.batch.pollTimer);
  state.batch.pollTimer = null;
  state.batch.pollTarget = null;
  if (state.sseAbort) state.sseAbort.abort();
  state.sseAbort = null;
  if (state.sseReconnectTimer) clearTimeout(state.sseReconnectTimer);
  state.sseReconnectTimer = null;
}

function logout(message = "") {
  stopAllTimers();
  if (state.agent.chat.abort) state.agent.chat.abort.abort();
  state.agent.chat.abort = null;
  closeOverlay();
  closeSheet(false);
  state.token = null;
  state.snapshot = null;
  state.view = "overview";
  state.site = null;
  state.tasks.jobs = [];
  state.tasks.fetchedAt = null;
  state.tasks.sites = [];
  state.tasks.error = null;
  state.batch = { jobs: [], activeId: null, pollTimer: null, pollTarget: null, loading: false };
  state.audit = { entries: [], loading: false, loaded: false };
  state.agent = {
    loaded: false,
    loading: false,
    config: null,
    tab: "chat",
    remote: null,
    testResult: null,
    syncResult: null,
    busy: false,
    chat: {
      threadId: "",
      messages: [],
      streaming: false,
      abort: null,
      workMode: "",
      pendingApproval: null,
      nextId: 1,
    },
    sessions: { loading: false, loaded: false, items: [], error: null },
  };
  renderLogin(message);
}

function handleUnauthorized() {
  if ($("#loginScreen").hidden === false) return;
  logout("管理员授权已失效，请重新登录。");
}

function setLiveState(mode) {
  const el = $("#liveState");
  el.classList.remove("is-live", "is-reconnecting");
  const label = $("span", el);
  if (mode === "live") {
    el.classList.add("is-live");
    if (label) label.textContent = "实时";
  } else if (mode === "reconnecting") {
    el.classList.add("is-reconnecting");
    if (label) label.textContent = "重连中";
  } else if (label) {
    label.textContent = "连接中";
  }
}

function applySnapshot(snapshot, { render = true } = {}) {
  state.snapshot = snapshot;
  updateAppbar();
  if (state.site) updateOverlayHeader();
  if (!render) return;
  if (state.view === "overview" && !state.site) renderOverview();
  if (state.site && state.site.tab === "overview") renderSiteBody();
}

function handleSseBlock(block) {
  let event = "message";
  const dataLines = [];
  for (const line of block.split("\n")) {
    if (!line || line.startsWith(":")) continue;
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
  }
  if (event === "snapshot" && dataLines.length > 0) {
    try {
      applySnapshot(JSON.parse(dataLines.join("\n")));
      setLiveState("live");
    } catch {
      // ignore malformed frame
    }
  }
}

function scheduleSseReconnect() {
  if (!state.token || state.sseReconnectTimer) return;
  state.sseReconnectTimer = setTimeout(() => {
    state.sseReconnectTimer = null;
    if (state.token) void connectSse();
  }, 2500);
}

function stopSse() {
  if (state.sseAbort) {
    state.sseAbort.abort();
    state.sseAbort = null;
  }
  if (state.sseReconnectTimer) {
    clearTimeout(state.sseReconnectTimer);
    state.sseReconnectTimer = null;
  }
  setLiveState("connecting");
}

async function connectSse() {
  if (!state.token) return;
  stopSse();
  const controller = new AbortController();
  state.sseAbort = controller;
  try {
    const response = await fetch("/api/sse", {
      headers: { Authorization: `Bearer ${state.token}` },
      credentials: "omit",
      cache: "no-store",
      signal: controller.signal,
    });
    if (response.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!response.ok || !response.body) throw new Error(`SSE HTTP ${response.status}`);
    setLiveState("live");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let index = buffer.indexOf("\n\n");
      while (index >= 0) {
        handleSseBlock(buffer.slice(0, index));
        buffer = buffer.slice(index + 2);
        index = buffer.indexOf("\n\n");
      }
    }
    if (state.sseAbort === controller) {
      state.sseAbort = null;
      setLiveState("reconnecting");
      scheduleSseReconnect();
    }
  } catch {
    if (controller.signal.aborted) return;
    if (state.sseAbort === controller) {
      state.sseAbort = null;
      setLiveState("reconnecting");
      scheduleSseReconnect();
    }
  }
}

/* ---------- navigation / appbar ---------- */

function updateAppbar() {
  const title = $("#appTitle");
  const sub = $("#appSub");
  const names = {
    overview: "集群总览",
    tasks: "任务中心",
    batch: "批量运维",
    agent: "DeepAgent",
    more: "更多",
    config: "集群配置",
    audit: "审计日志",
  };
  if (title) title.textContent = names[state.view] || "LAN Ops";
  if (!sub) return;
  if (state.view === "overview" && state.snapshot) {
    sub.textContent = `在线 ${state.snapshot.cluster.online}/${state.snapshot.cluster.enabled} · ${fmtRelative(state.snapshot.cluster.lastPollAt)}`;
  } else if (state.view === "agent") {
    const model = state.agent.config?.model;
    sub.textContent = LOCAL_MODE
      ? model?.baseUrl
        ? `本机 · ${model.model || "未填模型"}`
        : "本机内置 · 未配置模型"
      : state.agent.config?.baseUrl || "未配置 DeepAgent";
  } else {
    sub.textContent = LOCAL_MODE ? "本机独立模式" : "LAN Ops Cluster";
  }
  const activeTab = ["overview", "tasks", "batch", "agent"].includes(state.view)
    ? state.view
    : "more";
  $$("#tabbar .tab-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.tab === activeTab);
  });
  $("#refreshBtn").disabled = state.loading;
}

function setTab(tab, { force = false } = {}) {
  closeOverlay();
  if (state.view === "tasks" && tab !== "tasks" && state.tasks.pollTimer) {
    clearTimeout(state.tasks.pollTimer);
    state.tasks.pollTimer = null;
  }
  if (state.view === "agent" && tab !== "agent" && state.agent.chat.abort) {
    // 对话流可以在后台继续收尾，但离开页面时主动中止更省流量
    state.agent.chat.abort.abort();
    state.agent.chat.abort = null;
    state.agent.chat.streaming = false;
  }
  if (state.view === "batch" && tab !== "batch") {
    if (state.batch.pollTimer) clearTimeout(state.batch.pollTimer);
    state.batch.pollTimer = null;
    state.batch.pollTarget = null;
  }
  state.view = tab;
  renderView();
  if (tab === "tasks") {
    void loadTasks();
  } else if (tab === "batch") {
    void loadBatchJobs();
  } else if (tab === "agent") {
    void ensureAgentConfig();
    if (state.agent.tab === "sessions") void loadAgentSessions();
  } else if (tab === "audit") {
    void loadAudit();
  }
  void force;
}

function renderView() {
  $("#view").classList.toggle("agent-chat-view", state.view === "agent" && state.agent.tab === "chat");
  updateAppbar();
  if (state.view === "overview") renderOverview();
  else if (state.view === "tasks") renderTasksView();
  else if (state.view === "batch") renderBatchView();
  else if (state.view === "agent") renderAgentView();
  else if (state.view === "more") renderMoreView();
  else if (state.view === "config") renderConfigView();
  else if (state.view === "audit") renderAuditView();
}

async function refreshAll() {
  if (state.loading) return;
  state.loading = true;
  updateAppbar();
  try {
    const snapshot = await api("/api/refresh", { method: "POST", body: {} });
    applySnapshot(snapshot);
    if (state.view === "config") renderConfigView();
    showToast(`巡检完成：${snapshot.cluster.online}/${snapshot.cluster.enabled} 在线`, "success");
  } catch (error) {
    showToast(`巡检失败：${error.message}`, "error");
  } finally {
    state.loading = false;
    updateAppbar();
  }
}

function handleRefreshButton() {
  if (state.view === "overview") return void refreshAll();
  if (state.view === "tasks") return void loadTasks();
  if (state.view === "batch") return void loadBatchJobs();
  if (state.view === "audit") return void loadAudit();
  if (state.view === "agent") {
    if (state.agent.tab === "sessions") return void loadAgentSessions();
    state.agent.loaded = false;
    return void ensureAgentConfig();
  }
  return void refreshAll();
}

/* ---------- overview ---------- */

function renderOverview() {
  const snapshot = state.snapshot;
  if (!snapshot) {
    $("#view").innerHTML = `<div class="card pad empty-state"><strong>正在加载集群状态…</strong>请稍候</div>`;
    return;
  }
  const { cluster, sites } = snapshot;
  const kpis = `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">在线站点</div>
        <div class="kpi-value">${cluster.online}<small> / ${cluster.enabled}</small></div>
        <div class="kpi-sub">共 ${cluster.total} 个 · ${cluster.disabled} 个停用</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">在途任务</div>
        <div class="kpi-value">${cluster.activeJobs}</div>
        <div class="kpi-sub">来自在线站点</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">可用磁盘</div>
        <div class="kpi-value" style="font-size:18px">${esc(fmtBytes(cluster.diskFreeBytes))}</div>
        <div class="kpi-sub">在线站点磁盘合计</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">平均延迟</div>
        <div class="kpi-value">${cluster.avgLatencyMs === null ? "—" : esc(fmtMs(cluster.avgLatencyMs))}</div>
        <div class="kpi-sub">巡检间隔 ${Math.round(snapshot.settings.monitorIntervalMs / 1000)}s</div>
      </div>
    </div>
  `;
  const cards = sites.map(siteCardHtml).join("");
  $("#view").innerHTML = `
    <div class="page-head">
      <div>
        <p style="margin:0">统一巡检 ${sites.length} 个 LAN Operations MCP 站点 · 最近 ${esc(fmtRelative(cluster.lastPollAt))} · ${cluster.polling ? "正在巡检…" : "空闲"}</p>
      </div>
    </div>
    ${kpis}
    ${cards || `<div class="card pad empty-state"><strong>没有站点配置</strong>请前往“更多 → 集群配置”添加监控节点</div>`}
    <p class="muted" style="margin:14px 4px 0;font-size:11px;line-height:1.6">可用 MCP 工具：${snapshot.availableTools.map((tool) => `<code>${esc(tool)}</code>`).join(" ")}</p>
  `;
}

function siteCardHtml(site) {
  const rt = site.runtime;
  const st = statusOf(site);
  const activeJobs = rt.systemStatus?.active_jobs;
  const endpointDisplay = String(site.endpoint).replace(/^https?:\/\//, "");
  const notice = !site.hasToken
    ? `<div class="notice warn" style="margin-top:9px">尚未配置 admin token，无法巡检。<button class="btn sm soft" type="button" data-action="open-site-config" data-site="${esc(site.id)}" style="margin-left:6px">配置</button></div>`
    : !site.enabled
      ? `<div class="notice" style="margin-top:9px">站点已停用，不参与自动巡检与批量默认选择。</div>`
      : rt.error
        ? `<div class="notice error" style="margin-top:9px">${esc(rt.error)}</div>`
        : "";
  return `
    <article class="site-card">
      <div class="site-head">
        <div style="min-width:0">
          <div class="site-title">
            <span class="status-dot ${st}"></span>
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(site.name)}</span>
            <span class="id">#${esc(site.id)}</span>
          </div>
          <div class="site-endpoint">${esc(endpointDisplay)}</div>
        </div>
        ${statusPill(site)}
      </div>
      <div class="metric-grid">
        <div class="metric">
          <div class="metric-label">服务端</div>
          <div class="metric-value">${esc(rt.serverInfo ? `${rt.serverInfo.name} ${rt.serverInfo.version}`.trim() : "—")}</div>
        </div>
        <div class="metric">
          <div class="metric-label">探测延迟</div>
          <div class="metric-value">${esc(fmtMs(rt.latencyMs))}</div>
        </div>
        <div class="metric">
          <div class="metric-label">负载 1/5/15</div>
          <div class="metric-value">${esc(fmtLoad(rt.systemStatus))}</div>
        </div>
        <div class="metric">
          <div class="metric-label">可用磁盘</div>
          <div class="metric-value">${esc(fmtBytes(rt.systemStatus?.disk_free_bytes))}</div>
        </div>
        <div class="metric">
          <div class="metric-label">在途任务</div>
          <div class="metric-value">${typeof activeJobs === "number" ? activeJobs : "—"}</div>
        </div>
        <div class="metric">
          <div class="metric-label">工具 / Token</div>
          <div class="metric-value">${rt.tools.length || "—"} 个 · ${site.hasToken ? "已配置" : "缺失"}</div>
        </div>
      </div>
      <div class="spark-box">
        <div>
          <div class="spark-label">延迟趋势 · 最近 ${Math.min(60, rt.history.length)} 次</div>
          <div class="spark-value">${rt.history.length ? `latest ${esc(fmtMs(rt.latencyMs))}` : "等待首次巡检"}</div>
        </div>
        ${sparklineSvg(rt.history)}
      </div>
      <div class="site-foot">
        <div class="site-foot-meta">最近巡检 ${esc(fmtRelative(rt.lastCheckAt))}</div>
        <div class="row" style="gap:6px;flex:none">
          <button class="btn sm secondary" type="button" data-action="refresh-site" data-site="${esc(site.id)}" aria-label="刷新站点">${icon("refresh", 14)}</button>
          <button class="btn sm secondary" type="button" data-action="open-site-config" data-site="${esc(site.id)}">配置</button>
          <button class="btn sm primary" type="button" data-action="open-site" data-site="${esc(site.id)}">详情</button>
        </div>
      </div>
      ${notice}
    </article>
  `;
}

async function refreshSite(siteId) {
  try {
    const snapshot = await api("/api/refresh", { method: "POST", body: { ids: [siteId] } });
    applySnapshot(snapshot);
    const site = siteById(siteId);
    if (site) {
      showToast(
        site.runtime.online
          ? `${site.name} 在线 · ${fmtMs(site.runtime.latencyMs)}`
          : `${site.name} 巡检失败：${site.runtime.error || "未知错误"}`,
        site.runtime.online ? "success" : "error"
      );
    }
  } catch (error) {
    showToast(`巡检失败：${error.message}`, "error");
  }
}

/* ---------- site overlay ---------- */

const overlay = () => $("#overlay");

function openSite(siteId, tab = "overview") {
  const site = siteById(siteId);
  if (!site) return;
  state.site = {
    siteId,
    tab,
    files: null,
    preview: null,
    jobs: null,
    jobFilter: "all",
    jobDetail: null,
    tools: null,
    selectedTool: null,
    rawResult: null,
    commandResult: null,
    testResult: null,
  };
  overlay().hidden = false;
  document.body.style.overflow = "hidden";
  renderOverlay();
  ensureSiteTabData(tab);
}

function closeOverlay() {
  if (overlay().hidden) return;
  overlay().hidden = true;
  document.body.style.overflow = "";
  state.site = null;
}

function updateOverlayHeader() {
  if (!state.site) return;
  const site = siteById(state.site.siteId);
  if (!site) return;
  $("#overlayTitle").textContent = site.name;
  $("#overlaySub").textContent = `#${site.id} · ${site.endpoint}`;
  const pill = $("#overlayStatus");
  pill.className = `pill ${statusOf(site) === "online" ? "online" : statusOf(site) === "offline" ? "offline" : statusOf(site) === "pending" ? "pending" : "muted"}`;
  pill.textContent = statusLabel(statusOf(site));
}

function renderOverlay() {
  if (!state.site) return;
  updateOverlayHeader();
  $("#overlayTabs").innerHTML = SITE_TABS.map(
    ([tab, label]) =>
      `<button type="button" class="seg-btn ${state.site.tab === tab ? "is-active" : ""}" data-action="site-tab" data-tab="${tab}">${label}</button>`
  ).join("");
  renderSiteBody();
}

function renderSiteBody() {
  const site = state.site ? siteById(state.site.siteId) : null;
  if (!site || !state.site) return;
  const body = $("#overlayBody");
  const prevScroll = body.scrollTop;
  const tab = state.site.tab;
  if (tab === "overview") body.innerHTML = siteOverviewHtml(site);
  else if (tab === "command") body.innerHTML = siteCommandHtml(site);
  else if (tab === "files") body.innerHTML = siteFilesHtml(site);
  else if (tab === "jobs") body.innerHTML = siteJobsHtml(site);
  else if (tab === "tools") body.innerHTML = siteToolsHtml(site);
  else if (tab === "config") body.innerHTML = siteConfigHtml(site);
  body.scrollTop = prevScroll;
}

function ensureSiteTabData(tab) {
  const site = state.site ? siteById(state.site.siteId) : null;
  if (!site || !state.site) return;
  if (tab === "files" && !state.site.files) void loadSiteFiles(site.workspace);
  else if (tab === "jobs" && !state.site.jobs) void loadSiteJobs();
  else if (tab === "tools" && !state.site.tools && !site.runtime.tools.length) void refreshSiteTools();
}

function siteOverviewHtml(site) {
  const rt = site.runtime;
  const status = rt.systemStatus;
  const kv = `
    <div class="kv-grid">
      <div class="kv-item"><div class="kv-label">状态</div><div class="kv-value">${statusPill(site)}</div></div>
      <div class="kv-item"><div class="kv-label">探测延迟</div><div class="kv-value">${esc(fmtMs(rt.latencyMs))}</div></div>
      <div class="kv-item"><div class="kv-label">服务端</div><div class="kv-value">${esc(rt.serverInfo ? `${rt.serverInfo.name} ${rt.serverInfo.version}`.trim() : "—")}</div></div>
      <div class="kv-item"><div class="kv-label">协议版本</div><div class="kv-value mono">${esc(rt.protocolVersion || "—")}</div></div>
      <div class="kv-item"><div class="kv-label">最近巡检</div><div class="kv-value">${esc(fmtDateTime(rt.lastCheckAt))}</div></div>
      <div class="kv-item"><div class="kv-label">最近成功</div><div class="kv-value">${esc(fmtDateTime(rt.lastOkAt))}</div></div>
      <div class="kv-item"><div class="kv-label">Token</div><div class="kv-value">${site.hasToken ? esc(site.tokenSource || "已配置") : "未配置"}</div></div>
      <div class="kv-item"><div class="kv-label">超时 / TLS</div><div class="kv-value">${esc(String(site.timeoutMs))} ms · ${site.tlsVerify ? "校验" : "跳过"}</div></div>
      <div class="kv-item" style="grid-column:1/-1"><div class="kv-label">远端工作区</div><div class="kv-value mono">${esc(status?.workspace || site.workspace)}</div></div>
      <div class="kv-item" style="grid-column:1/-1"><div class="kv-label">权限开关</div><div class="kv-value">exec=${status?.exec_enabled === true ? "on" : status?.exec_enabled === false ? "off" : "—"} · write=${status?.files_write_enabled === true ? "on" : status?.files_write_enabled === false ? "off" : "—"} · deploy=${status?.deploy_enabled === true ? "on" : status?.deploy_enabled === false ? "off" : "—"}</div></div>
    </div>
  `;
  const tools = rt.tools.length
    ? rt.tools.map((tool) => `<span class="chip" style="padding:4px 8px;min-height:0"><code>${esc(tool.name)}</code></span>`).join("")
    : `<span class="muted">尚未获取工具列表</span>`;
  return `
    ${rt.error ? `<div class="notice error" style="margin-bottom:10px">${esc(rt.error)}</div>` : ""}
    <section class="section">
      <div class="section-title">运行状态 <button class="btn sm secondary" type="button" data-action="site-refresh">${icon("refresh", 13)} 刷新</button></div>
      ${kv}
    </section>
    <section class="section">
      <div class="section-title">system_status</div>
      <pre class="console">${esc(JSON.stringify(status ?? { hint: "尚无数据" }, null, 2))}</pre>
    </section>
    <section class="section">
      <div class="section-title">工具列表 <span class="muted">${rt.tools.length} 个</span></div>
      <div class="row wrap">${tools}</div>
    </section>
    ${
      rt.instructions
        ? `<section class="section"><div class="section-title">服务端说明</div><pre class="console light" style="max-height:180px">${esc(rt.instructions)}</pre></section>`
        : ""
    }
  `;
}

function commandResultHtml() {
  const result = state.site?.commandResult;
  if (!result) {
    return `<div class="empty-state"><strong>尚无执行结果</strong>提交命令后在此显示状态、退出码与完整输出。</div>`;
  }
  if (result.error) return `<div class="notice error">${esc(result.error)}</div>`;
  const job = result.job;
  const ok = job.status === "succeeded" && (job.exit_code === 0 || job.exit_code == null);
  return `
    <div class="row wrap" style="margin-bottom:8px">
      <span class="pill ${ok ? "online" : "offline"}">${esc(job.status)}</span>
      <span class="pill muted">exit=${esc(job.exit_code == null ? "—" : String(job.exit_code))}</span>
      <span class="pill muted">${esc(fmtDuration(result.durationMs))}</span>
      <span class="pill muted">${esc(job.id)}</span>
      ${job.truncated ? `<span class="pill pending">已截断</span>` : ""}
    </div>
    ${job.error ? `<div class="notice error" style="margin-bottom:8px">${esc(job.error)}</div>` : ""}
    <pre class="console">${esc(job.output || "")}</pre>
  `;
}

function siteCommandHtml(site) {
  return `
    <form id="siteCommandForm" class="card pad">
      <div class="field">
        <label for="siteCommandInput">命令（bash -lc）</label>
        <textarea id="siteCommandInput" class="textarea mono" placeholder="hostname; uptime">hostname; id -un; uptime</textarea>
        <span class="hint">命令以站点用户身份执行，拥有完整权限；提交前会弹窗确认。</span>
      </div>
      <div class="form-grid two">
        <div class="field">
          <label for="siteCommandCwd">工作目录</label>
          <input id="siteCommandCwd" class="input mono" value="${esc(site.workspace)}" spellcheck="false" />
        </div>
        <div class="field">
          <label for="siteCommandTimeout">超时（秒）</label>
          <input id="siteCommandTimeout" class="input" type="number" min="5" max="600" step="5" value="60" inputmode="numeric" />
        </div>
      </div>
      <div class="form-actions">
        <button class="btn primary block" id="siteCommandSubmit" type="submit">${icon("play", 15)} 执行命令</button>
      </div>
    </form>
    <section class="section">
      <div class="section-title">执行结果</div>
      <div id="siteCommandResult">${commandResultHtml()}</div>
    </section>
  `;
}

function filePreviewHtml() {
  const preview = state.site?.preview;
  if (!preview) return "";
  if (preview.loading) {
    return `<div class="card pad" style="margin-top:10px"><div class="muted">读取中…</div><div class="mono" style="font-size:11px;margin-top:4px">${esc(preview.path)}</div></div>`;
  }
  if (preview.error) return `<div class="notice error" style="margin-top:10px">${esc(preview.error)}</div>`;
  return `
    <div class="card" style="margin-top:10px;overflow:hidden">
      <div class="row between" style="padding:8px 11px;background:var(--panel-soft);border-bottom:1px solid var(--line);font-size:11px">
        <span class="mono" style="word-break:break-all">${esc(preview.path)}</span>
        <span class="muted">${esc(preview.meta || "")}</span>
      </div>
      <pre class="console light" style="border:0;border-radius:0;max-height:300px">${esc(preview.text || "")}</pre>
    </div>
  `;
}

function siteFilesHtml(site) {
  const files = state.site?.files;
  const currentPath = files?.path || site.workspace;
  const atRoot = !isUnderWorkspace(currentPath, site.workspace) || currentPath === site.workspace;
  let panel = "";
  if (!files) {
    panel = `<div class="card pad empty-state"><strong>尚未浏览文件</strong>点击“浏览”读取工作区目录。</div>`;
  } else if (files.loading) {
    panel = `<div class="card pad empty-state"><strong>正在读取目录…</strong>${esc(files.path)}</div>`;
  } else if (files.error) {
    panel = `<div class="notice error">${esc(files.error)}</div>`;
  } else if (!files.entries?.length) {
    panel = `<div class="card pad empty-state"><strong>目录为空</strong>${esc(files.path)}</div>`;
  } else {
    panel = `<div class="file-list">${files.entries
      .map((entry) => {
        const target = joinPosix(files.path, entry.name);
        return `
          <button type="button" class="file-row ${entry.directory ? "is-dir" : ""}" data-action="file-open" data-path="${esc(target)}" data-dir="${entry.directory ? "1" : "0"}">
            ${icon(entry.directory ? "folder" : "file", 17)}
            <span class="name">${esc(entry.name)}</span>
            <span class="pill ${entry.directory ? "online" : "muted"}">${entry.directory ? "目录" : entry.symlink ? "链接" : "文件"}</span>
          </button>`;
      })
      .join("")}</div>`;
  }
  return `
    <form id="siteFilesForm" class="row" style="margin-bottom:10px">
      <input id="siteFilesPath" class="input mono" value="${esc(currentPath)}" spellcheck="false" placeholder="${esc(site.workspace)}" />
      <button class="btn primary sm" type="submit">浏览</button>
    </form>
    <div class="row" style="margin-bottom:10px;gap:6px">
      <button class="btn sm secondary" type="button" data-action="file-up" ${atRoot ? "disabled" : ""}>${icon("up", 13)} 上级</button>
      <button class="btn sm secondary" type="button" data-action="file-workspace">${icon("home", 13)} 工作区</button>
    </div>
    ${panel}
    ${filePreviewHtml()}
  `;
}

function siteJobsHtml(site) {
  const jobs = state.site?.jobs;
  let content = "";
  if (!jobs) {
    content = `<div class="card pad empty-state"><strong>尚未加载任务</strong>点击“刷新任务”读取 list_jobs。</div>`;
  } else if (jobs.loading) {
    content = `<div class="card pad empty-state"><strong>正在加载任务列表…</strong></div>`;
  } else if (jobs.error) {
    content = `<div class="notice error">${esc(jobs.error)}</div>`;
  } else {
    const filter = state.site.jobFilter || "all";
    const items = [...(jobs.items || [])].sort((a, b) => jobCreatedMs(b) - jobCreatedMs(a));
    const activeCount = items.filter((job) => isActiveJobStatus(job.status)).length;
    const historyCount = items.length - activeCount;
    const filtered = items.filter((job) => {
      if (filter === "active") return isActiveJobStatus(job.status);
      if (filter === "history") return !isActiveJobStatus(job.status);
      return true;
    });
    const chips = `
      <div class="chip-row" style="margin-bottom:10px">
        <button class="chip ${filter === "all" ? "is-active" : ""}" type="button" data-action="site-job-filter" data-filter="all">全部 ${items.length}</button>
        <button class="chip ${filter === "active" ? "is-active" : ""}" type="button" data-action="site-job-filter" data-filter="active">在途 ${activeCount}</button>
        <button class="chip ${filter === "history" ? "is-active" : ""}" type="button" data-action="site-job-filter" data-filter="history">历史 ${historyCount}</button>
      </div>
    `;
    if (!filtered.length) {
      content = `${chips}<div class="card pad empty-state"><strong>没有符合条件的任务</strong>${items.length ? "切换筛选查看其它任务" : "该站点当前没有 MCP 任务记录"}</div>`;
    } else {
      content = `${chips}${filtered
        .map((job) => {
          const id = typeof job.id === "string" ? job.id : "";
          const active = isActiveJobStatus(job.status);
          return `
            <div class="job-card">
              <div class="row between">
                <span class="job-title">${esc(id || "—")}</span>
                ${jobStatusPill(job.status)}
              </div>
              <div class="job-meta">
                <span>${esc(fmtCreated(job.created))}</span>
                <span>exit=${esc(job.exit_code == null ? "—" : String(job.exit_code))}</span>
                ${job.truncated ? `<span class="pill pending">截断</span>` : ""}
              </div>
              <div class="row" style="gap:7px">
                <button class="btn sm secondary grow" type="button" data-action="site-job-view" data-job="${esc(id)}">查看输出</button>
                ${active ? `<button class="btn sm danger-soft grow" type="button" data-action="site-job-cancel" data-job="${esc(id)}">取消任务</button>` : ""}
              </div>
            </div>
          `;
        })
        .join("")}`;
    }
  }
  return `
    <div class="row between" style="margin-bottom:10px">
      <span class="muted" style="font-size:12px">远端 list_jobs</span>
      <button class="btn sm secondary" type="button" data-action="site-jobs-refresh">${icon("refresh", 13)} 刷新任务</button>
    </div>
    <div id="siteJobsPanel">${content}</div>
  `;
}

function siteToolsListHtml(site) {
  const tools = state.site?.tools?.length ? state.site.tools : site.runtime.tools;
  if (!tools || !tools.length) {
    return `<div class="card pad empty-state"><strong>暂无工具列表</strong>点击“刷新工具”读取 tools/list。</div>`;
  }
  return tools
    .map(
      (tool) => `
      <details class="tool-call">
        <summary style="cursor:pointer;font-weight:600;font-size:12.5px"><code>${esc(tool.name)}</code>${tool.description ? ` <span class="muted" style="font-weight:400;font-size:11.5px">${esc(tool.description)}</span>` : ""}</summary>
        <pre>${esc(JSON.stringify(tool.inputSchema ?? {}, null, 2))}</pre>
      </details>`
    )
    .join("");
}

function siteToolResultHtml() {
  const raw = state.site?.rawResult;
  if (!raw) {
    return `<div class="empty-state"><strong>尚无调用结果</strong>选择工具并填写 JSON 参数后调用。</div>`;
  }
  if (raw.loading) return `<div class="notice info">正在调用 ${esc(raw.tool)}…</div>`;
  if (!raw.ok) return `<div class="notice error">${esc(raw.error)}</div>`;
  const text = typeof raw.result === "string" ? raw.result : JSON.stringify(raw.result, null, 2);
  return `
    <div class="row wrap" style="margin-bottom:8px">
      <span class="pill online">调用成功</span>
      <span class="pill muted">${esc(raw.tool)}</span>
      <span class="pill muted">${esc(fmtMs(raw.latencyMs))}</span>
    </div>
    <pre class="console">${esc(text ?? "null")}</pre>
  `;
}

function siteToolsHtml(site) {
  const tools = state.site?.tools?.length ? state.site.tools : site.runtime.tools;
  const names = tools.length ? tools.map((tool) => tool.name) : state.snapshot?.availableTools || [];
  const selected =
    state.site?.selectedTool && names.includes(state.site.selectedTool)
      ? state.site.selectedTool
      : names[0] || "";
  const defaultArgs = selected ? JSON.stringify(defaultArgsFor(selected, site), null, 2) : "{}";
  return `
    <section class="section">
      <div class="section-title">已暴露工具 <button class="btn sm secondary" type="button" data-action="site-tools-refresh">${icon("refresh", 13)} 刷新工具</button></div>
      <div id="siteToolsList">${siteToolsListHtml(site)}</div>
    </section>
    <section class="section">
      <div class="section-title">原始工具调用</div>
      <form id="siteToolForm" class="card pad">
        <div class="field">
          <label for="siteToolSelect">工具</label>
          <select id="siteToolSelect" class="select mono" ${names.length ? "" : "disabled"}>
            ${names.map((name) => `<option value="${esc(name)}" ${name === selected ? "selected" : ""}>${esc(name)}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label for="siteToolArgs">arguments（JSON 对象）</label>
          <textarea id="siteToolArgs" class="textarea mono" spellcheck="false">${esc(defaultArgs)}</textarea>
          <span class="hint">写操作（${[...MUTATING_TOOLS].join(" / ")}）提交前会确认。</span>
        </div>
        <button class="btn primary block" type="submit" ${names.length ? "" : "disabled"}>${icon("play", 14)} 调用工具</button>
      </form>
      <div id="siteToolResult" style="margin-top:10px">${siteToolResultHtml()}</div>
    </section>
  `;
}

function siteConfigHtml(site) {
  const testResult = state.site?.testResult;
  let testHtml = "";
  if (testResult?.loading) testHtml = `<div class="notice info">正在测试连接…</div>`;
  else if (testResult?.error) testHtml = `<div class="notice error">连接失败：${esc(testResult.error)}</div>`;
  else if (testResult?.data) {
    const info = testResult.data.serverInfo
      ? `${testResult.data.serverInfo.name} ${testResult.data.serverInfo.version}`.trim()
      : "MCP";
    testHtml = `<div class="notice success">连接成功：${esc(info)} · ${testResult.data.toolCount} 个工具 · ${esc(fmtMs(testResult.data.latencyMs))}</div>`;
  }
  return `
    <form id="siteConfigForm" class="card pad">
      <div class="field">
        <label for="siteCfgName">站点名称</label>
        <input id="siteCfgName" class="input" value="${esc(site.name)}" maxlength="64" />
      </div>
      <div class="field">
        <label for="siteCfgEndpoint">MCP Endpoint</label>
        <input id="siteCfgEndpoint" class="input mono" type="url" value="${esc(site.endpoint)}" spellcheck="false" />
      </div>
      <div class="field">
        <label for="siteCfgWorkspace">工作区根目录（绝对路径）</label>
        <input id="siteCfgWorkspace" class="input mono" value="${esc(site.workspace)}" spellcheck="false" />
      </div>
      <div class="form-grid two">
        <div class="field">
          <label for="siteCfgTimeout">超时（毫秒）</label>
          <input id="siteCfgTimeout" class="input" type="number" min="1000" max="600000" step="1000" value="${site.timeoutMs}" inputmode="numeric" />
        </div>
        <div class="field" style="justify-content:flex-end">
          <label class="check-row"><input id="siteCfgEnabled" type="checkbox" ${site.enabled ? "checked" : ""} /> 启用自动巡检</label>
          <label class="check-row"><input id="siteCfgTls" type="checkbox" ${site.tlsVerify ? "checked" : ""} /> 校验 TLS</label>
        </div>
      </div>
      <div class="field">
        <label for="siteCfgToken">admin token</label>
        <input id="siteCfgToken" class="input mono" type="password" autocomplete="new-password" placeholder="${site.hasToken ? "已配置（留空保持不变）" : "请输入 admin token"}" />
        <span class="hint">${esc(tokenStateText(site))}</span>
        ${site.hasToken ? `<label class="check-row"><input id="siteCfgClearToken" type="checkbox" /> 清除已保存的 Token</label>` : ""}
      </div>
      <div id="siteCfgTestResult" style="margin-bottom:10px">${testHtml}</div>
      <div class="form-actions">
        <button class="btn secondary" id="siteCfgTestBtn" type="button" data-action="site-test">测试连接</button>
        <button class="btn primary" type="submit">保存配置</button>
      </div>
      ${
        site.builtin
          ? ""
          : `<div class="divider"></div><button class="btn danger-soft block" type="button" data-action="site-delete">删除此自定义节点</button>`
      }
    </form>
  `;
}

function readSiteConfigForm() {
  const token = $("#siteCfgToken")?.value.trim() || "";
  const clearToken = $("#siteCfgClearToken")?.checked === true;
  const patch = {
    name: $("#siteCfgName")?.value.trim() || "",
    endpoint: $("#siteCfgEndpoint")?.value.trim() || "",
    workspace: $("#siteCfgWorkspace")?.value.trim() || "",
    timeoutMs: Number($("#siteCfgTimeout")?.value),
    tlsVerify: $("#siteCfgTls")?.checked === true,
    enabled: $("#siteCfgEnabled")?.checked === true,
  };
  if (clearToken) patch.clearToken = true;
  else if (token) patch.token = token;
  return patch;
}

function validateSitePatch(patch) {
  if (!patch.name) return "站点名称不能为空";
  if (!/^https?:\/\//i.test(patch.endpoint)) return "Endpoint 必须以 http:// 或 https:// 开头";
  try {
    new URL(patch.endpoint);
  } catch {
    return "Endpoint 不是合法 URL";
  }
  if (!patch.workspace.startsWith("/")) return "工作区必须是绝对路径";
  if (!Number.isFinite(patch.timeoutMs) || patch.timeoutMs < 1000 || patch.timeoutMs > 600000) {
    return "超时需在 1000 ~ 600000 ms 之间";
  }
  return null;
}

async function saveSiteConfig() {
  if (!state.site) return;
  const site = siteById(state.site.siteId);
  if (!site) return;
  const patch = readSiteConfigForm();
  const problem = validateSitePatch(patch);
  if (problem) {
    showToast(problem, "error");
    return;
  }
  if (patch.clearToken) {
    const ok = await confirmSheet({
      title: "确认清除 Token",
      message: `将清除 ${site.name} 的 admin token，清除后无法继续巡检。`,
      confirmText: "清除并保存",
      danger: true,
    });
    if (!ok) return;
  }
  try {
    const next = await api(`/api/sites/${encodeURIComponent(site.id)}`, {
      method: "PUT",
      body: patch,
    });
    applySnapshot(next);
    if (state.site) state.site.testResult = null;
    renderSiteBody();
    showToast("站点配置已保存", "success");
  } catch (error) {
    showToast(`保存失败：${error.message}`, "error");
  }
}

async function testSiteConfig() {
  if (!state.site) return;
  const siteId = state.site.siteId;
  const patch = readSiteConfigForm();
  const problem = validateSitePatch(patch);
  if (problem) {
    showToast(problem, "error");
    return;
  }
  const body = {
    endpoint: patch.endpoint,
    tlsVerify: patch.tlsVerify,
    timeoutMs: patch.timeoutMs,
  };
  if (patch.clearToken) body.clearToken = true;
  else if (patch.token) body.token = patch.token;
  state.site.testResult = { loading: true };
  const testBtn = $("#siteCfgTestBtn");
  if (testBtn) testBtn.disabled = true;
  updateSiteTestResultDom();
  try {
    const data = await api(`/api/sites/${encodeURIComponent(siteId)}/test`, {
      method: "POST",
      body,
    });
    if (!state.site) return;
    state.site.testResult = { data };
  } catch (error) {
    if (!state.site) return;
    state.site.testResult = { error: error.message };
  }
  if (testBtn) testBtn.disabled = false;
  updateSiteTestResultDom();
}

function updateSiteTestResultDom() {
  const el = $("#siteCfgTestResult");
  if (!el || !state.site) return;
  const testResult = state.site.testResult;
  if (testResult?.loading) {
    el.innerHTML = `<div class="notice info">正在测试连接…</div>`;
  } else if (testResult?.error) {
    el.innerHTML = `<div class="notice error">连接失败：${esc(testResult.error)}</div>`;
  } else if (testResult?.data) {
    const info = testResult.data.serverInfo
      ? `${testResult.data.serverInfo.name} ${testResult.data.serverInfo.version}`.trim()
      : "MCP";
    el.innerHTML = `<div class="notice success">连接成功：${esc(info)} · ${testResult.data.toolCount} 个工具 · ${esc(fmtMs(testResult.data.latencyMs))}</div>`;
  } else {
    el.innerHTML = "";
  }
}

async function deleteCustomSite() {
  if (!state.site) return;
  const site = siteById(state.site.siteId);
  if (!site) return;
  const ok = await confirmSheet({
    title: "删除监控节点",
    message: `从控制台移除自定义节点 ${site.name}（#${site.id}），不会影响远端 MCP 服务。`,
    confirmText: "删除节点",
    danger: true,
  });
  if (!ok) return;
  try {
    const snapshot = await api(`/api/sites/${encodeURIComponent(site.id)}`, { method: "DELETE" });
    applySnapshot(snapshot);
    closeOverlay();
    renderView();
    showToast(`已删除节点 ${site.name}`, "success");
  } catch (error) {
    showToast(`删除失败：${error.message}`, "error");
  }
}

async function loadSiteFiles(targetPath) {
  if (!state.site) return;
  const site = siteById(state.site.siteId);
  if (!site) return;
  const current = state.site;
  const target = (targetPath || "").trim() || site.workspace;
  current.files = { path: target, loading: true, entries: null, error: null };
  current.preview = null;
  renderSiteBody();
  try {
    const data = await api(
      `/api/sites/${encodeURIComponent(site.id)}/files?path=${encodeURIComponent(target)}`
    );
    if (state.site !== current) return;
    const entries = normalizeFileEntries(data.result);
    current.files = {
      path: data.path || target,
      loading: false,
      entries,
      error: entries === null ? "服务端返回了无法识别的文件列表" : null,
    };
  } catch (error) {
    if (state.site === current) {
      current.files = { path: target, loading: false, entries: null, error: error.message };
    }
  }
  if (state.site === current) renderSiteBody();
}

async function loadSiteFile(path) {
  if (!state.site) return;
  const current = state.site;
  current.preview = { path, loading: true, text: "", meta: "", error: null };
  renderSiteBody();
  try {
    const data = await api(
      `/api/sites/${encodeURIComponent(current.siteId)}/file?path=${encodeURIComponent(path)}&offset=0&limit=65536`
    );
    if (state.site !== current) return;
    const content = fileContentFromResult(data.result);
    current.preview = { path, loading: false, text: content.text, meta: content.meta, error: null };
  } catch (error) {
    if (state.site === current) {
      current.preview = { path, loading: false, text: "", meta: "", error: error.message };
    }
  }
  if (state.site === current) renderSiteBody();
}

async function loadSiteJobs() {
  if (!state.site) return;
  const current = state.site;
  current.jobs = { loading: true, items: [], error: null };
  renderSiteBody();
  try {
    const data = await api(`/api/sites/${encodeURIComponent(current.siteId)}/jobs`);
    if (state.site !== current) return;
    current.jobs = {
      loading: false,
      items: Array.isArray(data.jobs) ? data.jobs : [],
      error: null,
    };
  } catch (error) {
    if (state.site === current) {
      current.jobs = { loading: false, items: [], error: error.message };
    }
  }
  if (state.site === current) renderSiteBody();
}

async function refreshSiteTools() {
  if (!state.site) return;
  const current = state.site;
  try {
    const data = await api(`/api/sites/${encodeURIComponent(current.siteId)}/tools`);
    if (state.site !== current) return;
    current.tools = Array.isArray(data.tools) ? data.tools : [];
    current.selectedTool = null;
    renderSiteBody();
    showToast(`已获取 ${current.tools.length} 个工具`, "success");
  } catch (error) {
    showToast(`获取工具失败：${error.message}`, "error");
  }
}

async function submitSiteCommand() {
  if (!state.site) return;
  const current = state.site;
  const command = $("#siteCommandInput")?.value.trim() || "";
  const cwd = $("#siteCommandCwd")?.value.trim() || "";
  const timeoutSec = Number($("#siteCommandTimeout")?.value);
  if (!command) return showToast("请输入要执行的命令", "error");
  if (!Number.isFinite(timeoutSec) || timeoutSec < 5 || timeoutSec > 600) {
    return showToast("超时需在 5 ~ 600 秒之间", "error");
  }
  const ok = await confirmSheet({
    title: "确认执行命令",
    message: `将在 ${siteById(current.siteId)?.name || current.siteId} 上执行命令，命令以站点用户身份运行。`,
    detail: command,
    confirmText: "确认执行",
    danger: true,
  });
  if (!ok || state.site !== current) return;
  const button = $("#siteCommandSubmit");
  if (button) {
    button.disabled = true;
    button.textContent = "执行中…";
  }
  const started = performance.now();
  try {
    const data = await api(`/api/sites/${encodeURIComponent(current.siteId)}/command`, {
      method: "POST",
      body: { command, cwd: cwd || undefined, timeoutSec },
    });
    if (state.site !== current) return;
    current.commandResult = {
      job: data.job,
      durationMs: Math.max(0, Math.round(performance.now() - started)),
      at: Date.now(),
    };
  } catch (error) {
    if (state.site !== current) return;
    current.commandResult = { error: error.message };
  }
  if (state.site === current) {
    const resultEl = $("#siteCommandResult");
    if (resultEl) {
      resultEl.innerHTML = commandResultHtml();
      const submit = $("#siteCommandSubmit");
      if (submit) {
        submit.disabled = false;
        submit.innerHTML = `${icon("play", 15)} 执行命令`;
      }
    } else {
      renderSiteBody();
    }
  }
}

async function submitSiteToolCall() {
  if (!state.site) return;
  const current = state.site;
  const tool = $("#siteToolSelect")?.value || "";
  const raw = $("#siteToolArgs")?.value.trim() || "{}";
  if (!tool) return showToast("请选择工具", "error");
  let args;
  try {
    args = JSON.parse(raw);
  } catch {
    return showToast("arguments 不是合法 JSON", "error");
  }
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return showToast("arguments 必须是 JSON 对象", "error");
  }
  if (MUTATING_TOOLS.has(tool)) {
    const ok = await confirmSheet({
      title: `确认调用 ${tool}`,
      message: "这是写操作，会直接作用于远端主机。",
      detail: raw,
      confirmText: "确认调用",
      danger: true,
    });
    if (!ok || state.site !== current) return;
  }
  current.rawResult = { loading: true, tool };
  updateSiteToolResultDom();
  try {
    const data = await api(`/api/sites/${encodeURIComponent(current.siteId)}/call`, {
      method: "POST",
      body: { tool, arguments: args },
    });
    if (state.site !== current) return;
    current.rawResult = {
      ok: true,
      tool,
      result: data.result,
      latencyMs: data.latencyMs,
      at: data.at,
    };
  } catch (error) {
    if (state.site !== current) return;
    current.rawResult = { ok: false, tool, error: error.message };
  }
  if (state.site === current) updateSiteToolResultDom();
}

function updateSiteToolResultDom() {
  const el = $("#siteToolResult");
  if (el) el.innerHTML = siteToolResultHtml();
}

/* ---------- job detail sheet (task center + site) ---------- */

function jobDetailHtml(job) {
  if (!job) return "";
  const active = isActiveJobStatus(job.status);
  return `
    <div class="row wrap" style="margin-bottom:10px">
      ${jobStatusPill(job.status)}
      ${active ? `<span class="pill pending">执行中</span>` : ""}
      ${job.truncated === true || job.truncated === 1 ? `<span class="pill pending">输出已截断</span>` : ""}
    </div>
    <div class="kv-grid">
      <div class="kv-item"><div class="kv-label">任务 ID</div><div class="kv-value mono">${esc(job.id || "—")}</div></div>
      <div class="kv-item"><div class="kv-label">创建时间</div><div class="kv-value">${esc(fmtCreated(job.created))}</div></div>
      <div class="kv-item"><div class="kv-label">退出码</div><div class="kv-value">${esc(job.exit_code == null ? "—" : String(job.exit_code))}</div></div>
      <div class="kv-item"><div class="kv-label">actor</div><div class="kv-value mono">${esc(job.actor || "—")}</div></div>
      <div class="kv-item"><div class="kv-label">peer_ip</div><div class="kv-value mono">${esc(job.peer_ip || "—")}</div></div>
      <div class="kv-item"><div class="kv-label">站点</div><div class="kv-value">${esc(job.siteName || job.siteId || "—")}</div></div>
    </div>
    ${job.error ? `<div class="notice error" style="margin-top:10px">${esc(job.error)}</div>` : ""}
    <div class="section-title" style="margin-top:14px">任务输出</div>
    <pre class="console">${esc(typeof job.output === "string" ? job.output : "")}</pre>
  `;
}

function renderJobSheet() {
  const jobState = state.sheet.job;
  if (!jobState) return;
  $("#sheetTitle").textContent = `任务 ${jobState.jobId}`;
  const body = $("#sheetBody");
  if (jobState.loading && !jobState.data) {
    body.innerHTML = `<div class="notice info">正在读取任务详情…</div>`;
  } else if (jobState.error) {
    body.innerHTML = `<div class="notice error">${esc(jobState.error)}</div>`;
  } else {
    body.innerHTML = jobDetailHtml(jobState.data);
  }
  const active = jobState.data ? isActiveJobStatus(jobState.data.status) : true;
  $("#sheetActions").innerHTML = `
    <button class="btn secondary" type="button" data-sheet-close>关闭</button>
    ${active ? `<button class="btn danger-soft" type="button" data-action="sheet-job-cancel">取消任务</button>` : ""}
  `;
}

async function openJobSheet(siteId, jobId) {
  if (state.sheet.job?.timer) clearTimeout(state.sheet.job.timer);
  state.sheet.resolver = null;
  state.sheet.kind = "job";
  state.sheet.job = { siteId, jobId, loading: true, data: null, error: null, timer: null };
  openSheet({ title: `任务 ${jobId}`, bodyHtml: `<div class="notice info">正在读取任务详情…</div>` });
  await pollJobSheet();
}

async function pollJobSheet() {
  const jobState = state.sheet.job;
  if (!jobState) return;
  try {
    const data = await api(
      `/api/sites/${encodeURIComponent(jobState.siteId)}/jobs/${encodeURIComponent(jobState.jobId)}`
    );
    if (state.sheet.job !== jobState) return;
    jobState.loading = false;
    jobState.error = null;
    jobState.data = data.result;
  } catch (error) {
    if (state.sheet.job !== jobState) return;
    jobState.loading = false;
    jobState.error = error.message;
  }
  renderJobSheet();
  if (
    state.sheet.job === jobState &&
    jobState.data &&
    isActiveJobStatus(jobState.data.status)
  ) {
    jobState.timer = setTimeout(() => void pollJobSheet(), 2000);
  }
}

async function cancelJobById(siteId, jobId, { refresh, reopenJobSheet = false } = {}) {
  const site = siteById(siteId);
  const ok = await confirmSheet({
    title: "确认取消远端任务",
    message: `向 ${site?.name || siteId} 下发 cancel_job，取消任务 ${jobId}。`,
    confirmText: "取消任务",
    danger: true,
  });
  if (!ok) return;
  try {
    await api(
      `/api/sites/${encodeURIComponent(siteId)}/jobs/${encodeURIComponent(jobId)}/cancel`,
      { method: "POST", body: {} }
    );
    showToast(`已提交取消请求：${jobId}`, "success");
    if (refresh === "tasks") void loadTasks();
    if (refresh === "site" && state.site) void loadSiteJobs();
    if (reopenJobSheet) await openJobSheet(siteId, jobId);
  } catch (error) {
    showToast(`取消失败：${error.message}`, "error");
  }
}

/* ---------- tasks ---------- */

function stopTaskPolling() {
  if (state.tasks.pollTimer) clearTimeout(state.tasks.pollTimer);
  state.tasks.pollTimer = null;
}

function scheduleTaskPolling() {
  stopTaskPolling();
  if (!state.token || state.view !== "tasks" || !state.tasks.auto) return;
  state.tasks.pollTimer = setTimeout(() => {
    state.tasks.pollTimer = null;
    if (state.view !== "tasks" || !state.tasks.auto) return;
    if (document.visibilityState === "hidden") {
      scheduleTaskPolling();
      return;
    }
    void loadTasks();
  }, 5000);
}

async function loadTasks() {
  if (state.tasks.loading) {
    scheduleTaskPolling();
    return;
  }
  state.tasks.loading = true;
  if (state.view === "tasks") updateTasksDom();
  try {
    const data = await api("/api/jobs");
    state.tasks.fetchedAt = data.fetchedAt;
    state.tasks.jobs = Array.isArray(data.jobs) ? data.jobs : [];
    state.tasks.sites = Array.isArray(data.sites) ? data.sites : [];
    state.tasks.totalActive = data.totalActive ?? 0;
    state.tasks.totalHistory = data.totalHistory ?? 0;
    state.tasks.error = null;
  } catch (error) {
    state.tasks.error = error.message;
  } finally {
    state.tasks.loading = false;
    if (state.view === "tasks") updateTasksDom();
    scheduleTaskPolling();
  }
}

function filteredTaskJobs() {
  const search = state.tasks.search.trim().toLowerCase();
  return state.tasks.jobs
    .filter((job) => {
      if (state.tasks.siteId !== "all" && String(job.siteId) !== state.tasks.siteId) return false;
      const active = isActiveJobStatus(job.status);
      if (state.tasks.filter === "active" && !active) return false;
      if (state.tasks.filter === "history" && active) return false;
      if (!search) return true;
      return [job.id, job.status, job.siteId, job.siteName, job.actor, job.exit_code, job.error]
        .map((v) => String(v ?? ""))
        .join(" ")
        .toLowerCase()
        .includes(search);
    })
    .sort((a, b) => jobCreatedMs(b) - jobCreatedMs(a));
}

function renderTasksView() {
  const sites = state.snapshot?.sites || [];
  if (state.tasks.siteId !== "all" && !sites.some((site) => site.id === state.tasks.siteId)) {
    state.tasks.siteId = "all";
  }
  const siteOptions = [
    `<option value="all" ${state.tasks.siteId === "all" ? "selected" : ""}>全部站点</option>`,
    ...sites.map(
      (site) =>
        `<option value="${esc(site.id)}" ${state.tasks.siteId === site.id ? "selected" : ""}>${esc(site.name)} (#${esc(site.id)})</option>`
    ),
  ].join("");
  $("#view").innerHTML = `
    <div class="kpi-grid" id="taskKpis"></div>
    <div id="taskErrors"></div>
    <div class="row" style="margin-bottom:9px;gap:6px">
      <select id="taskSiteFilter" class="select" style="flex:1">${siteOptions}</select>
      <button class="btn sm secondary" type="button" data-action="task-refresh">${icon("refresh", 14)} 刷新</button>
    </div>
    <div class="chip-row" style="margin-bottom:9px">
      <button class="chip" type="button" data-action="task-filter" data-filter="all">全部</button>
      <button class="chip" type="button" data-action="task-filter" data-filter="active">在途</button>
      <button class="chip" type="button" data-action="task-filter" data-filter="history">历史</button>
    </div>
    <input id="taskSearch" class="input" type="search" placeholder="搜索任务 ID / 状态 / 站点 / actor" value="${esc(state.tasks.search)}" style="margin-bottom:9px" />
    <label class="check-row" style="margin-bottom:6px"><input id="taskAuto" type="checkbox" ${state.tasks.auto ? "checked" : ""} /> 每 5 秒自动刷新</label>
    <div id="taskList"></div>
  `;
  updateTasksDom();
}

function updateTasksDom() {
  if (state.view !== "tasks") return;
  const kpis = $("#taskKpis");
  if (kpis) {
    const okSites = state.tasks.sites.filter((site) => site.ok).length;
    kpis.innerHTML = `
      <div class="kpi-card"><div class="kpi-label">在途任务</div><div class="kpi-value">${state.tasks.totalActive}</div><div class="kpi-sub">排队 / 执行中</div></div>
      <div class="kpi-card"><div class="kpi-label">历史任务</div><div class="kpi-value">${state.tasks.totalHistory}</div><div class="kpi-sub">成功 / 失败 / 取消</div></div>
      <div class="kpi-card"><div class="kpi-label">活跃站点</div><div class="kpi-value">${okSites}<small> / ${state.tasks.sites.length}</small></div><div class="kpi-sub">停用或未配置 Token 不参与</div></div>
      <div class="kpi-card"><div class="kpi-label">最近刷新</div><div class="kpi-value" style="font-size:15px">${esc(state.tasks.fetchedAt ? fmtRelative(state.tasks.fetchedAt) : "尚未刷新")}</div><div class="kpi-sub">${state.tasks.loading ? "正在刷新…" : state.tasks.auto ? "自动刷新开启" : "自动刷新关闭"}</div></div>
    `;
  }
  const errors = $("#taskErrors");
  if (errors) {
    const parts = [];
    if (state.tasks.error) {
      parts.push(`<div class="notice error" style="margin-bottom:8px">任务聚合失败：${esc(state.tasks.error)}</div>`);
    }
    const failed = state.tasks.sites.filter((site) => !site.ok);
    if (failed.length) {
      parts.push(
        `<div class="notice warn" style="margin-bottom:8px">部分站点失败：${failed
          .map((site) => `${esc(site.siteName)}：${esc(site.error || "未知错误")}`)
          .join("；")}</div>`
      );
    }
    errors.innerHTML = parts.join("");
  }
  $$('[data-action="task-filter"]').forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.filter === state.tasks.filter);
  });
  const list = $("#taskList");
  if (!list) return;
  if (!state.tasks.fetchedAt && state.tasks.loading) {
    list.innerHTML = `<div class="card pad empty-state"><strong>正在加载任务列表…</strong>聚合所有启用站点的 list_jobs</div>`;
    return;
  }
  const filtered = filteredTaskJobs();
  if (!filtered.length) {
    list.innerHTML = `<div class="card pad empty-state"><strong>暂无任务</strong>${
      state.tasks.jobs.length ? "没有符合筛选条件的任务" : "启用的站点当前没有任务记录"
    }</div>`;
    return;
  }
  const display = filtered.slice(0, 200);
  list.innerHTML = `
    <div class="muted" style="font-size:11.5px;margin:0 2px 8px">显示 ${display.length} / 匹配 ${filtered.length}，共 ${state.tasks.jobs.length} 条</div>
    ${display
      .map((job) => {
        const active = isActiveJobStatus(job.status);
        const siteName = job.siteName || siteById(job.siteId)?.name || job.siteId;
        return `
          <div class="job-card">
            <div class="row between">
              <div style="min-width:0">
                <div style="font-weight:600;font-size:13.5px">${esc(siteName)} <span class="muted mono" style="font-size:10.5px">#${esc(job.siteId)}</span></div>
                <div class="job-title" style="margin-top:2px">${esc(job.id || "—")}</div>
              </div>
              ${jobStatusPill(job.status)}
            </div>
            <div class="job-meta">
              <span>${esc(fmtCreated(job.created))}</span>
              <span>exit=${esc(job.exit_code == null ? "—" : String(job.exit_code))}</span>
              ${job.truncated ? `<span class="pill pending">截断</span>` : ""}
            </div>
            ${job.error ? `<div class="notice error" style="margin-bottom:7px;font-size:11.5px">${esc(job.error)}</div>` : ""}
            <div class="row" style="gap:7px">
              <button class="btn sm secondary grow" type="button" data-action="task-open" data-site="${esc(job.siteId)}" data-job="${esc(job.id)}">详情</button>
              ${active ? `<button class="btn sm danger-soft grow" type="button" data-action="task-cancel" data-site="${esc(job.siteId)}" data-job="${esc(job.id)}">取消</button>` : ""}
            </div>
          </div>
        `;
      })
      .join("")}
  `;
}

/* ---------- batch ---------- */

function upsertBatchJob(job) {
  const index = state.batch.jobs.findIndex((item) => item.id === job.id);
  if (index >= 0) state.batch.jobs[index] = job;
  else state.batch.jobs.unshift(job);
  state.batch.jobs.sort((a, b) => b.createdAt - a.createdAt);
}

function batchResultsHtml() {
  const active = state.batch.jobs.find((job) => job.id === state.batch.activeId) || null;
  const pills = state.batch.jobs.length
    ? `<div class="chip-row" style="margin-bottom:10px">${state.batch.jobs
        .slice(0, 12)
        .map(
          (job) =>
            `<button class="chip ${job.id === state.batch.activeId ? "is-active" : ""}" type="button" data-action="batch-select" data-job="${esc(job.id)}">${esc(job.id)} · ${esc(job.status)}</button>`
        )
        .join("")}</div>`
    : "";
  if (!active) {
    return `<div class="empty-state"><strong>暂无批量任务</strong>选择预设或填写命令并提交后，在此查看每个站点的输出。</div>`;
  }
  const duration = active.finishedAt ? active.finishedAt - active.createdAt : Date.now() - active.createdAt;
  const statusPill =
    active.status === "succeeded"
      ? `<span class="pill online">全部成功</span>`
      : active.status === "partial"
        ? `<span class="pill pending">部分成功</span>`
        : active.status === "failed"
          ? `<span class="pill offline">失败</span>`
          : `<span class="pill pending">执行中</span>`;
  return `
    <div class="row between" style="margin-bottom:6px;flex-wrap:wrap">
      <div><strong style="font-size:14px">${esc(active.id)}</strong> ${statusPill}</div>
      <button class="btn sm secondary" type="button" data-action="batch-refresh">${icon("refresh", 13)} 刷新</button>
    </div>
    <div class="muted" style="font-size:11.5px;margin-bottom:8px">${esc(fmtDateTime(active.createdAt))} · 耗时 ${esc(fmtDuration(duration))} · 超时 ${active.timeoutSec}s</div>
    ${pills}
    <pre class="console light" style="max-height:110px;margin-bottom:10px">${esc(active.command)}</pre>
    ${active.sites
      .map((siteResult) => {
        const site = siteById(siteResult.siteId);
        const name = site ? `${site.name} (#${site.id})` : siteResult.siteId;
        const pill =
          siteResult.status === "succeeded"
            ? `<span class="pill online">成功</span>`
            : siteResult.status === "failed"
              ? `<span class="pill offline">失败</span>`
              : siteResult.status === "running"
                ? `<span class="pill pending">执行中</span>`
                : `<span class="pill muted">排队中</span>`;
        return `
          <div class="job-card">
            <div class="row between">
              <strong style="font-size:13px">${esc(name)}</strong>
              ${pill}
            </div>
            <div class="job-meta">
              ${siteResult.exitCode != null ? `<span>exit=${esc(String(siteResult.exitCode))}</span>` : ""}
              ${siteResult.durationMs != null ? `<span>耗时 ${esc(fmtDuration(siteResult.durationMs))}</span>` : ""}
              ${siteResult.jobId ? `<span class="mono">${esc(siteResult.jobId)}</span>` : ""}
            </div>
            ${siteResult.error ? `<div class="notice error" style="margin-bottom:7px">${esc(siteResult.error)}</div>` : ""}
            ${
              siteResult.status === "queued" || siteResult.status === "running"
                ? `<div class="muted" style="font-size:12px">${siteResult.status === "queued" ? "等待执行…" : "正在远端执行…"}</div>`
                : `<details ${siteResult.status !== "queued" ? "open" : ""}><summary class="muted" style="font-size:12px;cursor:pointer">命令输出${siteResult.truncated ? "（已截断）" : ""}</summary><pre class="console" style="margin-top:7px;max-height:220px">${esc(siteResult.output || "")}</pre></details>`
            }
          </div>
        `;
      })
      .join("")}
  `;
}

function renderBatchView() {
  const snapshot = state.snapshot;
  if (!snapshot) {
    $("#view").innerHTML = `<div class="card pad empty-state"><strong>正在加载站点…</strong></div>`;
    return;
  }
  const siteOptions = snapshot.sites
    .map((site) => {
      const disabled = !site.hasToken;
      const checked = site.enabled && site.hasToken;
      return `
        <label class="check-card ${disabled ? "is-disabled" : ""}">
          <input type="checkbox" data-batch-site="${esc(site.id)}" ${checked ? "checked" : ""} ${disabled ? "disabled" : ""} />
          <span class="status-dot ${statusOf(site)}"></span>
          <span style="flex:1;min-width:0">${esc(site.name)} <span class="muted">#${esc(site.id)}</span></span>
          ${!site.enabled ? `<span class="badge-soft">停用</span>` : !site.hasToken ? `<span class="badge-soft" style="background:var(--warn-soft);color:var(--warn)">缺 Token</span>` : ""}
        </label>
      `;
    })
    .join("");
  $("#view").innerHTML = `
    <form id="batchForm" class="card pad">
      <div class="section-title">命令下发</div>
      <div class="chip-row" style="margin-bottom:10px">
        ${BATCH_PRESETS.map(
          (preset) =>
            `<button class="chip" type="button" data-action="batch-preset" data-command="${esc(preset.command)}">${esc(preset.label)}</button>`
        ).join("")}
      </div>
      <div class="field">
        <label for="batchCommand">命令（bash -lc）</label>
        <textarea id="batchCommand" class="textarea mono" placeholder="hostname; uptime">hostname; id -un; uptime</textarea>
      </div>
      <div class="form-grid two">
        <div class="field">
          <label for="batchCwd">工作目录（可选）</label>
          <input id="batchCwd" class="input mono" placeholder="默认站点工作区" spellcheck="false" />
        </div>
        <div class="field">
          <label for="batchTimeout">单站超时（秒）</label>
          <input id="batchTimeout" class="input" type="number" min="5" max="600" step="5" value="60" inputmode="numeric" />
        </div>
      </div>
      <div class="field">
        <span>目标站点</span>
        <div class="check-grid">${siteOptions}</div>
      </div>
      <button class="btn primary block" type="submit">${icon("play", 15)} 执行批量命令</button>
    </form>
    <section class="section">
      <div class="section-title">任务结果</div>
      <div class="card pad" id="batchResults">${batchResultsHtml()}</div>
    </section>
  `;
}

function updateBatchResults() {
  const container = $("#batchResults");
  if (container && state.view === "batch") container.innerHTML = batchResultsHtml();
}

async function loadBatchJobs() {
  try {
    const data = await api("/api/batch");
    state.batch.jobs = Array.isArray(data.jobs) ? data.jobs : [];
    if (!state.batch.activeId && state.batch.jobs.length) {
      state.batch.activeId = state.batch.jobs[0].id;
    }
    if (state.batch.activeId) {
      const active = state.batch.jobs.find((job) => job.id === state.batch.activeId);
      if (active?.status === "running") ensureBatchPolling(active.id);
    }
    updateBatchResults();
  } catch (error) {
    if (state.view === "batch") showToast(`加载批量任务失败：${error.message}`, "error");
  }
}

function ensureBatchPolling(jobId) {
  if (state.batch.pollTarget === jobId) return;
  state.batch.pollTarget = jobId;
  if (state.batch.pollTimer) clearTimeout(state.batch.pollTimer);
  const tick = async () => {
    if (state.batch.pollTarget !== jobId) return;
    try {
      const data = await api(`/api/batch/${encodeURIComponent(jobId)}`);
      if (state.batch.pollTarget !== jobId) return;
      upsertBatchJob(data.job);
      updateBatchResults();
      if (data.job.status === "running") {
        state.batch.pollTimer = setTimeout(tick, 1000);
        return;
      }
    } catch {
      // keep last state
    }
    if (state.batch.pollTarget === jobId) {
      state.batch.pollTarget = null;
      state.batch.pollTimer = null;
    }
  };
  void tick();
}

async function runBatchForm() {
  const command = $("#batchCommand")?.value.trim() || "";
  if (!command) return showToast("请输入要执行的命令", "error");
  const ids = $$("[data-batch-site]:checked").map((el) => el.dataset.batchSite);
  if (!ids.length) return showToast("请至少选择一个已配置 Token 的站点", "error");
  const cwd = $("#batchCwd")?.value.trim() || "";
  const timeoutSec = Number($("#batchTimeout")?.value);
  if (!Number.isFinite(timeoutSec) || timeoutSec < 5 || timeoutSec > 600) {
    return showToast("单站超时需在 5 ~ 600 秒之间", "error");
  }
  const siteNames = ids.map((id) => siteById(id)?.name || id).join("、");
  const ok = await confirmSheet({
    title: "确认批量执行命令",
    message: `将在 ${ids.length} 个站点（${siteNames}）执行以下命令，命令以站点用户身份运行。`,
    detail: command,
    confirmText: "确认执行",
    danger: true,
  });
  if (!ok) return;
  try {
    const data = await api("/api/batch", {
      method: "POST",
      body: { ids, command, cwd: cwd || undefined, timeoutSec },
    });
    upsertBatchJob(data.job);
    state.batch.activeId = data.job.id;
    updateBatchResults();
    ensureBatchPolling(data.job.id);
    showToast("批量任务已开始", "success");
  } catch (error) {
    showToast(`创建批量任务失败：${error.message}`, "error");
  }
}

/* ---------- more / config / audit ---------- */

function renderMoreView() {
  const snapshot = state.snapshot;
  const online = snapshot ? `${snapshot.cluster.online}/${snapshot.cluster.enabled} 在线` : "加载中";
  const android = !LOCAL_MODE && Boolean(window.AndroidShell);
  $("#view").innerHTML = `
    <div class="card pad" style="margin-bottom:12px">
      <div class="row between">
        <div>
          <div style="font-weight:650">${LOCAL_MODE ? "LAN Ops Mobile" : "LAN Ops Cluster"}</div>
          <div class="muted" style="font-size:11.5px;margin-top:2px">${esc(online)} · ${LOCAL_MODE ? "本机独立运行（不依赖集群服务）" : `管理员${state.peer ? ` · ${esc(state.peer)}` : ""}`}</div>
        </div>
        <span class="badge-soft">${icon("shield", 12)} Token 已加密</span>
      </div>
    </div>
    <div class="menu-list">
      <button class="menu-item" type="button" data-action="open-page" data-page="config">
        <span class="menu-icon">${icon("settings", 19)}</span>
        <span style="flex:1"><strong>集群配置</strong><span>站点 Endpoint、Token、巡检设置与新增节点</span></span>
        <span class="chevron">${icon("chevron", 18)}</span>
      </button>
      <button class="menu-item" type="button" data-action="open-page" data-page="audit">
        <span class="menu-icon">${icon("list", 19)}</span>
        <span style="flex:1"><strong>审计日志</strong><span>配置变更、命令、批量与 DeepAgent 操作摘要</span></span>
        <span class="chevron">${icon("chevron", 18)}</span>
      </button>
      <button class="menu-item" type="button" data-action="open-agent-config">
        <span class="menu-icon">${icon("chat", 19)}</span>
        <span style="flex:1"><strong>DeepAgent 配置</strong><span>${LOCAL_MODE ? "本机 Agent、模型参数与 MCP 工具接入" : "模型参数、作用域与 MCP 工具接入"}</span></span>
        <span class="chevron">${icon("chevron", 18)}</span>
      </button>
      ${
        android
          ? `<button class="menu-item" type="button" data-action="switch-server">
              <span class="menu-icon">${icon("swap", 19)}</span>
              <span style="flex:1"><strong>切换服务器</strong><span>修改 Android 应用连接的控制台地址</span></span>
              <span class="chevron">${icon("chevron", 18)}</span>
            </button>`
          : ""
      }
      ${
        LOCAL_MODE
          ? `<div class="card pad">
              <div class="muted" style="font-size:11.5px;line-height:1.65">本机独立模式：MCP 访问、DeepAgent 与加密凭证均在本应用内完成，不连接任何集群服务。模型与 MCP 站点仍通过手机所在网络访问其 HTTPS 地址。</div>
            </div>`
          : `<button class="menu-item" type="button" data-action="logout">
              <span class="menu-icon" style="background:var(--danger-soft);color:var(--danger)">${icon("logout", 19)}</span>
              <span style="flex:1"><strong>退出登录</strong><span>清除当前页面内存中的管理员 Token</span></span>
              <span class="chevron">${icon("chevron", 18)}</span>
            </button>`
      }
    </div>
  `;
}

function backHeaderHtml(title) {
  return `
    <div class="row" style="margin-bottom:10px">
      <button class="btn sm secondary" type="button" data-action="back-more">${icon("back", 14)} 返回</button>
      <strong style="font-size:16px;margin-left:4px">${esc(title)}</strong>
    </div>
  `;
}

function renderConfigView() {
  const snapshot = state.snapshot;
  if (!snapshot) {
    $("#view").innerHTML = `<div class="card pad empty-state">正在加载配置…</div>`;
    return;
  }
  const siteRows = snapshot.sites
    .map(
      (site) => `
      <div class="job-card">
        <div class="row between">
          <div class="site-title" style="min-width:0">
            <span class="status-dot ${statusOf(site)}"></span>
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(site.name)}</span>
            <span class="id">#${esc(site.id)}</span>
          </div>
          <span class="badge-soft" style="${site.hasToken ? "" : "background:var(--warn-soft);color:var(--warn)"}">${site.hasToken ? "Token 已配置" : "Token 缺失"}</span>
        </div>
        <div class="site-endpoint" style="max-width:100%">${esc(site.endpoint)}</div>
        <div class="row" style="margin-top:8px;gap:7px">
          <span class="pill muted">${site.builtin ? "预设" : "自定义"}</span>
          <span class="pill muted">${site.enabled ? "启用" : "停用"}</span>
          <span class="spacer"></span>
          <button class="btn sm primary" type="button" data-action="open-site-config" data-site="${esc(site.id)}">配置</button>
        </div>
      </div>
    `
    )
    .join("");
  $("#view").innerHTML = `
    ${backHeaderHtml(LOCAL_MODE ? "本机配置" : "集群配置")}
    <form id="configSettingsForm" class="card pad">
      <div class="section-title">巡检设置</div>
      <div class="form-grid two">
        <div class="field">
          <label for="cfgMonitorInterval">巡检间隔（秒）</label>
          <input id="cfgMonitorInterval" class="input" type="number" min="5" max="3600" step="1" value="${Math.round(snapshot.settings.monitorIntervalMs / 1000)}" inputmode="numeric" />
        </div>
        <div class="field">
          <label for="cfgStatusTimeout">探测超时（毫秒）</label>
          <input id="cfgStatusTimeout" class="input" type="number" min="1000" max="60000" step="500" value="${snapshot.settings.statusTimeoutMs}" inputmode="numeric" />
        </div>
      </div>
      <button class="btn primary block" type="submit">保存巡检设置</button>
    </form>
    ${
      LOCAL_MODE
        ? `<div class="notice info" style="margin-top:12px">本机模式：每个站点的 admin token 独立填写并加密保存。</div>
           <button class="btn secondary block" style="margin-top:12px" type="button" data-action="config-import">导入站点 / 模型配置</button>`
        : `<div class="row" style="gap:8px;margin-top:12px">
            <button class="btn secondary grow" type="button" data-action="import-local" data-overwrite="0">导入本机 Token</button>
            <button class="btn secondary grow" type="button" data-action="import-local" data-overwrite="1">覆盖导入</button>
          </div>`
    }
    <div class="row" style="margin:14px 2px 10px">
      <strong style="font-size:14px">MCP 监控节点</strong>
      <span class="spacer"></span>
      <button class="btn sm primary" type="button" data-action="add-node">${icon("plus", 14)} 新增节点</button>
    </div>
    <div class="stack">${siteRows}</div>
    <p class="muted" style="font-size:11px;line-height:1.6;margin:12px 4px 0">${
      LOCAL_MODE
        ? "Token 仅以 AES-256-GCM 密文保存在本机应用存储中，任何接口都不会回显明文。5 个预设节点可停用不可删除。"
        : "Token 仅以 AES-256-GCM 密文保存在服务端本地，任何接口都不会回显明文。5 个预设节点可停用不可删除。"
    }</p>
  `;
}

function openConfigImport() {
  openSheet({
    title: "导入配置（JSON）",
    kind: "config-import",
    bodyHtml: `<p>按站点 ID 合并，未提供字段和凭证保持不变。新节点需 endpoint、workspace 和 token。模型配置位于 deepAgent.model。</p>
      <p class="notice warn">仅导入可信文件；文件可能包含明文 Token / API Key，导入后会加密保存，请妥善保管并删除不再需要的副本。</p>
      <div class="field"><label for="configImportFile">选择 JSON 文件（最多 1MB）</label>
      <input id="configImportFile" type="file" accept=".json,application/json" /></div>
      <div class="field"><label for="configImportText">或粘贴 JSON</label>
      <textarea id="configImportText" class="textarea mono" spellcheck="false" maxlength="1048576" placeholder='{"version":1,"cluster":{"sites":[{"id":"31","enabled":true}]},"deepAgent":{"maxTurns":10000,"model":{"model":"模型名","baseUrl":"https://模型地址/v1"}}}'></textarea></div>
      <div id="configImportError" class="notice error" hidden></div>`,
    actionsHtml: `<button class="btn primary" type="button" data-action="config-import-apply">验证并合并配置</button>`,
  });
}

async function readConfigImportFile(file) {
  const error = $("#configImportError");
  try {
    if (!file) return;
    if (file.size > 1048576) throw new Error("文件不能超过 1MB");
    const text = await file.text();
    const target = $("#configImportText");
    if (target) target.value = text;
    if (error) error.hidden = true;
  } catch (failure) {
    if (error) {
      error.hidden = false;
      error.textContent = `读取失败：${failure.message}`;
    }
  }
}

async function applyConfigImport(button) {
  const error = $("#configImportError");
  button.disabled = true;
  try {
    const text = $("#configImportText")?.value || "";
    if (new TextEncoder().encode(text).length > 1048576) throw new Error("内容不能超过 1MB");
    let body;
    try { body = JSON.parse(text); } catch { throw new Error("不是有效的 JSON"); }
    const data = await api("/api/config/import", { method: "POST", body });
    applySnapshot(data.snapshot);
    state.agent.config = data.config;
    state.agent.loaded = true;
    $("#configImportText").value = "";
    closeSheet(false);
    renderView();
    showToast("站点和模型配置已合并，未提供的字段保持不变", "success");
  } catch (failure) {
    if (error) {
      error.hidden = false;
      error.textContent = `导入失败：${failure.message}`;
    }
  } finally {
    button.disabled = false;
  }
}

async function saveSettingsForm() {
  const intervalSec = Number($("#cfgMonitorInterval")?.value);
  const statusTimeoutMs = Number($("#cfgStatusTimeout")?.value);
  if (!Number.isFinite(intervalSec) || intervalSec < 5 || intervalSec > 3600) {
    return showToast("巡检间隔需在 5 ~ 3600 秒之间", "error");
  }
  if (!Number.isFinite(statusTimeoutMs) || statusTimeoutMs < 1000 || statusTimeoutMs > 60000) {
    return showToast("探测超时需在 1000 ~ 60000 ms 之间", "error");
  }
  try {
    const next = await api("/api/config", {
      method: "PUT",
      body: {
        settings: {
          monitorIntervalMs: Math.round(intervalSec * 1000),
          statusTimeoutMs: Math.round(statusTimeoutMs),
        },
      },
    });
    applySnapshot(next, { render: false });
    showToast("巡检设置已保存", "success");
  } catch (error) {
    showToast(`保存失败：${error.message}`, "error");
  }
}

async function importLocalTokens(overwrite) {
  if (overwrite) {
    const ok = await confirmSheet({
      title: "覆盖导入本机 Token",
      message: "读取服务端环境变量与 ~/.config 下的 ikc-lan-agent-token* 文件，覆盖已保存的预设站点 Token。",
      confirmText: "覆盖导入",
      danger: true,
    });
    if (!ok) return;
  }
  try {
    const data = await api("/api/sites/import-local", {
      method: "POST",
      body: { overwrite: Boolean(overwrite) },
    });
    applySnapshot(data.snapshot, { render: false });
    renderConfigView();
    const imported = (data.results || []).filter((item) => item.imported).map((item) => item.id);
    showToast(
      imported.length ? `已导入 Token：${imported.join("、")}` : "没有可导入的新 Token",
      imported.length ? "success" : ""
    );
  } catch (error) {
    showToast(`导入失败：${error.message}`, "error");
  }
}

function openAddNodeSheet() {
  openSheet({
    title: "新增监控节点",
    kind: "add-node",
    bodyHtml: `
      <form id="addNodeForm" autocomplete="off">
        <div class="form-grid two">
          <div class="field">
            <label for="addNodeId">节点 ID（可选）</label>
            <input id="addNodeId" class="input mono" maxlength="32" placeholder="留空自动生成" spellcheck="false" />
          </div>
          <div class="field">
            <label for="addNodeName">节点名称</label>
            <input id="addNodeName" class="input" maxlength="64" placeholder="站点 88" />
          </div>
        </div>
        <div class="field">
          <label for="addNodeEndpoint">MCP Endpoint</label>
          <input id="addNodeEndpoint" class="input mono" type="url" placeholder="https://10.x.x.x:8080/mcp" spellcheck="false" />
        </div>
        <div class="field">
          <label for="addNodeWorkspace">工作区根目录</label>
          <input id="addNodeWorkspace" class="input mono" placeholder="/ikc/lan-workspace" spellcheck="false" />
        </div>
        <div class="field">
          <label for="addNodeTimeout">调用超时（毫秒）</label>
          <input id="addNodeTimeout" class="input" type="number" min="1000" max="600000" step="1000" value="120000" inputmode="numeric" />
        </div>
        <div class="field">
          <label for="addNodeToken">admin token（必填）</label>
          <input id="addNodeToken" class="input mono" type="password" autocomplete="new-password" placeholder="节点 MCP 的 admin token" />
        </div>
        <label class="check-row"><input id="addNodeEnabled" type="checkbox" checked /> 启用自动巡检</label>
        <label class="check-row"><input id="addNodeTls" type="checkbox" /> 校验 TLS（内网自签保持关闭）</label>
      </form>
    `,
    actionsHtml: `
      <button class="btn secondary" type="button" data-sheet-close>取消</button>
      <button class="btn primary" type="submit" form="addNodeForm">新增节点</button>
    `,
  });
}

async function submitAddNodeForm() {
  const id = $("#addNodeId")?.value.trim() || "";
  const name = $("#addNodeName")?.value.trim() || "";
  const endpoint = $("#addNodeEndpoint")?.value.trim() || "";
  const workspace = $("#addNodeWorkspace")?.value.trim() || "";
  const timeoutMs = Number($("#addNodeTimeout")?.value);
  const token = $("#addNodeToken")?.value.trim() || "";
  if (id && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(id)) {
    return showToast("节点 ID 只能包含字母、数字、下划线和连字符", "error");
  }
  if (!name) return showToast("请填写节点名称", "error");
  if (!/^https?:\/\//i.test(endpoint)) return showToast("Endpoint 必须以 http(s):// 开头", "error");
  try {
    new URL(endpoint);
  } catch {
    return showToast("Endpoint 不是合法 URL", "error");
  }
  if (!workspace.startsWith("/")) return showToast("工作区必须是绝对路径", "error");
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1000 || timeoutMs > 600000) {
    return showToast("超时需在 1000 ~ 600000 ms 之间", "error");
  }
  if (!token) return showToast("请填写 admin token", "error");
  try {
    const data = await api("/api/sites", {
      method: "POST",
      body: {
        id: id || undefined,
        name,
        endpoint,
        workspace,
        timeoutMs,
        token,
        enabled: $("#addNodeEnabled")?.checked === true,
        tlsVerify: $("#addNodeTls")?.checked === true,
      },
    });
    applySnapshot(data.snapshot, { render: false });
    closeSheet(false);
    if (state.view === "config") renderConfigView();
    showToast(`已新增节点 ${data.site.name}（#${data.site.id}）`, "success");
  } catch (error) {
    showToast(`新增节点失败：${error.message}`, "error");
  }
}

async function loadAudit() {
  state.audit.loading = true;
  if (state.view === "audit") renderAuditView();
  try {
    const data = await api("/api/audit?limit=200");
    state.audit.entries = Array.isArray(data.entries) ? data.entries : [];
    state.audit.loaded = true;
  } catch (error) {
    showToast(`加载审计失败：${error.message}`, "error");
  } finally {
    state.audit.loading = false;
    if (state.view === "audit") renderAuditView();
  }
}

function renderAuditView() {
  const entries = state.audit.entries;
  const body = !state.audit.loaded && state.audit.loading
    ? `<div class="card pad empty-state"><strong>正在加载审计日志…</strong></div>`
    : entries.length === 0
      ? `<div class="card pad empty-state"><strong>暂无审计记录</strong></div>`
      : `<div class="stack">${entries
          .map(
            (entry) => `
            <div class="audit-item">
              <div class="audit-head">
                <span>${esc(entry.action)} ${entry.siteId ? `<span class="muted mono">#${esc(entry.siteId)}</span>` : ""}</span>
                <span class="pill ${entry.ok === false ? "offline" : "online"}">${entry.ok === false ? "失败" : "成功"}</span>
              </div>
              <div class="audit-detail">${esc(entry.detail || "—")}</div>
              <div class="audit-detail">${esc(fmtDateTime(entry.at))}</div>
            </div>`
          )
          .join("")}</div>`;
  $("#view").innerHTML = `
    ${backHeaderHtml("审计日志")}
    <div class="row" style="margin-bottom:10px">
      <span class="muted" style="font-size:11.5px">最多显示最近 200 条</span>
      <span class="spacer"></span>
      <button class="btn sm secondary" type="button" data-action="audit-refresh">${icon("refresh", 13)} 刷新</button>
    </div>
    ${body}
  `;
}

/* ---------- deepagent ---------- */

async function ensureAgentConfig() {
  if (state.agent.loaded || state.agent.loading) return;
  state.agent.loading = true;
  try {
    const data = await api("/api/deepagent");
    state.agent.config = data.config;
    state.agent.loaded = true;
  } catch (error) {
    showToast(`加载 DeepAgent 配置失败：${error.message}`, "error");
  } finally {
    state.agent.loading = false;
    if (state.view === "agent") renderAgentView();
  }
}

function renderAgentView() {
  $("#view").classList.toggle("agent-chat-view", state.agent.tab === "chat");
  const tabs = [
    ["chat", "对话"],
    ["config", "配置"],
    ["sessions", "会话"],
  ];
  const body = state.agent.tab === "chat" ? agentChatHtml() : state.agent.tab === "config" ? agentConfigHtml() : agentSessionsHtml();
  $("#view").innerHTML = `
    <div class="seg-tabs">
      ${tabs.map(
        ([tab, label]) =>
          `<button type="button" class="seg-btn ${state.agent.tab === tab ? "is-active" : ""}" data-action="agent-subtab" data-tab="${tab}">${label}</button>`
      ).join("")}
    </div>
    <div id="agentBody">${body}</div>
  `;
  if (state.agent.tab === "chat") scrollChatToBottom();
}

function renderAgentBody() {
  if (state.view !== "agent") return;
  if (state.agent.tab === "chat") {
    renderChatMessages();
  } else {
    const body = state.agent.tab === "config" ? agentConfigHtml() : agentSessionsHtml();
    const container = $("#agentBody");
    if (container) container.innerHTML = body;
  }
}

/* --- chat --- */

function agentConfigured() {
  const cfg = state.agent.config;
  if (!cfg) return false;
  if (LOCAL_MODE) {
    return Boolean(cfg.enabled && cfg.model?.model && cfg.model?.baseUrl);
  }
  return Boolean(cfg.enabled && cfg.baseUrl);
}

function agentChatHtml() {
  const disabled = !agentConfigured();
  return `
    <div class="chat-shell">
      <div class="chat-toolbar">
        <button class="btn sm secondary" type="button" data-action="agent-new-chat">新对话</button>
        ${LOCAL_MODE ? `<button class="btn sm secondary" type="button" data-action="agent-memory">记忆</button>` : ""}
        <select id="agentChatWorkMode" class="select" title="本轮工作模式">
          <option value="" ${state.agent.chat.workMode === "" ? "selected" : ""}>跟随配置</option>
          <option value="auto" ${state.agent.chat.workMode === "auto" ? "selected" : ""}>auto</option>
          <option value="approval" ${state.agent.chat.workMode === "approval" ? "selected" : ""}>approval</option>
        </select>
        <span class="spacer"></span>
        ${state.agent.chat.threadId ? `<span class="pill muted" style="max-width:130px;overflow:hidden;text-overflow:ellipsis">${esc(state.agent.chat.threadId)}</span>` : ""}
      </div>
      <div class="chat-messages" id="chatMessages">${chatMessagesHtml()}</div>
      ${
        disabled
          ? `<div class="notice warn">${
              LOCAL_MODE
                ? "本机 DeepAgent 尚未配置模型名称或模型 Endpoint。"
                : "DeepAgent 尚未配置服务地址或未启用。"
            }<button class="btn sm soft" type="button" data-action="agent-subtab" data-tab="config" style="margin-left:6px">去配置</button></div>`
          : `<div class="composer">
              <textarea id="agentInput" rows="1" maxlength="16000" aria-label="对话消息" placeholder="输入消息">${esc(state.agent.chat.draft || "")}</textarea>
              <button class="btn primary" id="agentSend" type="button" data-action="agent-send" ${state.agent.chat.streaming ? "disabled" : ""}>${state.agent.chat.streaming ? "…" : "发送"}</button>
              <button class="btn danger-soft" id="agentStop" type="button" data-action="agent-stop" ${state.agent.chat.streaming ? "" : "hidden"}>停止</button>
            </div>`
      }
    </div>
  `;
}

function chatMessagesHtml() {
  const messages = state.agent.chat.messages;
  if (!messages.length) {
    return `<div class="card pad empty-state"><strong>开始与 DeepAgent 对话</strong>已接入的 LAN Ops MCP 站点会作为外部工具供 Agent 调用；写操作在 approval 模式下会先请求你确认。</div>`;
  }
  return messages.map(chatMessageHtml).join("");
}

function stringifyMaybe(value) {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function chatMessageHtml(msg) {
  if (msg.role === "user") {
    return `
      <div class="bubble user" data-msg-id="${msg.id}">
        <div class="bubble-text">${esc(msg.text)}</div>
      </div>
    `;
  }
  const tools = (msg.tools || [])
    .map(
      (tool) => `
      <div class="bubble-tool">
        <div class="bubble-tool-head">
          <span>${esc(tool.tool)}</span>
          <span class="muted" style="font-weight:400">${tool.running ? "执行中…" : tool.durationMs != null ? esc(fmtDuration(tool.durationMs)) : ""}</span>
        </div>
        <pre>输入：${esc(stringifyMaybe(tool.input) || "{}")}</pre>
        ${tool.output ? `<pre>输出：${esc(stringifyMaybe(tool.output))}</pre>` : ""}
      </div>`
    )
    .join("");
  const plan = msg.plan?.length
    ? `<div class="plan-card"><strong>执行计划</strong><ol>${msg.plan.map((step) => `<li>${esc(step)}</li>`).join("")}</ol></div>`
    : "";
  const approval = msg.approval
    ? `<div class="approval-card">
        <strong>需要人工确认</strong>
        <div style="margin-top:4px">${(msg.approval.pendingTools || [])
          .map(
            (tool) =>
              `<div class="mono" style="font-size:11.5px">${esc(tool.name)} ${esc(stringifyMaybe(tool.args || {}))}</div>`
          )
          .join("")}</div>
        <div class="approval-actions">
          <button class="btn sm danger-soft grow" type="button" data-action="agent-reject" data-thread="${esc(msg.approval.threadId || state.agent.chat.threadId)}" ${state.agent.chat.streaming ? "disabled" : ""}>拒绝</button>
          <button class="btn sm primary grow" type="button" data-action="agent-approve" data-thread="${esc(msg.approval.threadId || state.agent.chat.threadId)}" ${state.agent.chat.streaming ? "disabled" : ""}>批准执行</button>
        </div>
      </div>`
    : "";
  const error = msg.error ? `<div class="bubble-error">${esc(msg.error)}</div>` : "";
  return `
    <div class="bubble assistant" data-msg-id="${msg.id}">
      <div class="bubble-text">${esc(msg.text)}</div>
      ${tools ? `<div class="bubble-tools">${tools}</div>` : ""}
      ${plan}
      ${approval}
      ${error}
      ${msg.at ? `<div class="bubble-meta">${esc(fmtDateTime(msg.at))}</div>` : ""}
    </div>
  `;
}

let chatTextFrame = null;
const pendingChatText = new Set();

function scheduleChatText(msgId) {
  pendingChatText.add(msgId);
  if (chatTextFrame !== null) return;
  chatTextFrame = requestAnimationFrame(() => {
    chatTextFrame = null;
    if (state.view === "agent" && state.agent.tab === "chat") {
      for (const id of pendingChatText) touchAssistantBubble(id);
      scrollChatToBottom();
    }
    pendingChatText.clear();
  });
}

function renderChatMessages() {
  if (chatTextFrame !== null) cancelAnimationFrame(chatTextFrame);
  chatTextFrame = null;
  pendingChatText.clear();
  if (state.view !== "agent" || state.agent.tab !== "chat") return;
  const container = $("#chatMessages");
  if (!container) return;
  container.innerHTML = chatMessagesHtml();
  const send = $("#agentSend");
  if (send) {
    send.disabled = state.agent.chat.streaming;
    send.textContent = state.agent.chat.streaming ? "…" : "发送";
  }
  const stop = $("#agentStop");
  if (stop) stop.hidden = !state.agent.chat.streaming;
  scrollChatToBottom();
}

function scrollChatToBottom() {
  const container = $("#chatMessages");
  if (!container) return;
  const candidates = [container, $("#view")];
  for (const el of candidates) {
    if (el) el.scrollTop = el.scrollHeight;
  }
}

function parseSseDataFrame(block) {
  const lines = block
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart());
  if (!lines.length) return null;
  const data = lines.join("\n").trim();
  if (!data || data === "[DONE]") return null;
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

function touchAssistantBubble(msgId) {
  const el = document.querySelector(`[data-msg-id="${msgId}"]`);
  if (!el) return;
  const textEl = $(".bubble-text", el);
  const msg = state.agent.chat.messages.find((item) => item.id === msgId);
  if (textEl && msg) textEl.textContent = msg.text;
}

function handleAgentFrame(frame, msg) {
  if (!frame || typeof frame !== "object") return;
  const type = frame.type;
  if (type === "session") {
    if (frame.threadId) state.agent.chat.threadId = frame.threadId;
    return;
  }
  if (type === "memory") {
    if (frame.status === "compressing") showToast("正在压缩会话记忆…");
    return;
  }
  if (type === "token") {
    msg.text += String(frame.content ?? "");
    scheduleChatText(msg.id);
    return;
  }
  if (type === "tool_start") {
    msg.tools.push({
      tool: String(frame.tool ?? "tool"),
      input: frame.input ?? {},
      output: "",
      running: true,
    });
    if (msg.tools.length > 1000) msg.tools.shift();
    renderChatMessages();
    return;
  }
  if (type === "tool_end") {
    const toolName = String(frame.tool ?? "");
    let record = [...msg.tools].reverse().find((item) => item.running && item.tool === toolName);
    if (!record) record = [...msg.tools].reverse().find((item) => item.running);
    if (record) {
      record.running = false;
      record.output = frame.output ?? "";
      record.durationMs = frame.durationMs ?? null;
    }
    renderChatMessages();
    return;
  }
  if (type === "tool_approval") {
    msg.approval = {
      threadId: frame.threadId || state.agent.chat.threadId,
      pendingTools: Array.isArray(frame.pendingTools) ? frame.pendingTools : [],
    };
    state.agent.chat.pendingApproval = msg.approval;
    if (frame.threadId) state.agent.chat.threadId = frame.threadId;
    renderChatMessages();
    return;
  }
  if (type === "plan") {
    msg.plan = Array.isArray(frame.steps) ? frame.steps : [];
    if (frame.threadId) state.agent.chat.threadId = frame.threadId;
    renderChatMessages();
    return;
  }
  if (type === "done") {
    if (frame.threadId) state.agent.chat.threadId = frame.threadId;
    msg.approval = null;
    state.agent.chat.pendingApproval = null;
    renderChatMessages();
    return;
  }
  if (type === "error") {
    msg.error = `${frame.message || "DeepAgent 错误"}${frame.errCode ? `（${frame.errCode}）` : ""}`;
    renderChatMessages();
  }
}

async function streamAgent(path, payload, msg) {
  if (state.agent.chat.abort) state.agent.chat.abort.abort();
  const controller = new AbortController();
  state.agent.chat.abort = controller;
  state.agent.chat.streaming = true;
  renderChatMessages();
  try {
    const response = await fetch(path, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${state.token}`,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
      credentials: "omit",
      cache: "no-store",
    });
    if (response.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!response.ok || !response.body) {
      let message = `请求失败（HTTP ${response.status}）`;
      try {
        const parsed = await response.json();
        message = parsed?.error?.message || message;
      } catch {
        // ignore
      }
      throw new Error(message);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let index = buffer.indexOf("\n\n");
      while (index >= 0) {
        const frame = parseSseDataFrame(buffer.slice(0, index));
        buffer = buffer.slice(index + 2);
        index = buffer.indexOf("\n\n");
        if (frame) handleAgentFrame(frame, msg);
      }
    }
    if (buffer.trim()) {
      const frame = parseSseDataFrame(buffer);
      if (frame) handleAgentFrame(frame, msg);
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      msg.error = error?.message || String(error);
    }
  } finally {
    if (state.agent.chat.abort === controller) state.agent.chat.abort = null;
    state.agent.chat.streaming = false;
    renderChatMessages();
  }
}

async function sendAgentMessage() {
  if (state.agent.chat.streaming) return;
  const input = $("#agentInput");
  const text = input?.value.trim() || "";
  if (!text) return;
  if (!agentConfigured()) {
    showToast(LOCAL_MODE ? "请先配置并启用本机 DeepAgent 模型" : "请先配置并启用 DeepAgent", "error");
    return;
  }
  input.value = "";
  input.style.height = "auto";
  state.agent.chat.draft = "";
  state.agent.chat.messages.push({
    id: state.agent.chat.nextId++,
    role: "user",
    text,
    at: Date.now(),
  });
  const assistant = {
    id: state.agent.chat.nextId++,
    role: "assistant",
    text: "",
    at: Date.now(),
    tools: [],
    plan: null,
    approval: null,
    error: null,
  };
  state.agent.chat.messages.push(assistant);
  state.agent.chat.messages = state.agent.chat.messages.slice(-1000);
  state.agent.chat.pendingApproval = null;
  renderChatMessages();
  await streamAgent(
    "/api/deepagent/chat",
    {
      message: text,
      threadId: state.agent.chat.threadId,
      workMode: state.agent.chat.workMode,
    },
    assistant
  );
}

async function respondApproval(approve) {
  if (state.agent.chat.streaming) return;
  const pending = state.agent.chat.pendingApproval;
  const threadId = pending?.threadId || state.agent.chat.threadId;
  if (!threadId) return showToast("没有待确认的工具调用", "error");
  const msg = state.agent.chat.messages.find((item) => item.approval);
  if (msg) msg.approval = null;
  state.agent.chat.pendingApproval = null;
  const assistant = {
    id: state.agent.chat.nextId++,
    role: "assistant",
    text: "",
    at: Date.now(),
    tools: [],
    plan: null,
    approval: null,
    error: null,
  };
  state.agent.chat.messages.push(assistant);
  renderChatMessages();
  await streamAgent(
    "/api/deepagent/approve",
    { threadId, approve, decisions: [] },
    assistant
  );
}

async function loadAgentSession(threadId) {
  try {
    const data = await api(`/api/deepagent/sessions/${encodeURIComponent(threadId)}`);
    const messages = (Array.isArray(data.messages) ? data.messages : []).map((item) => ({
      id: state.agent.chat.nextId++,
      role: item.role === "user" ? "user" : "assistant",
      text: typeof item.content === "string" ? item.content : "",
      at: item.at ? new Date(item.at).getTime() : null,
      tools: (Array.isArray(item.toolCalls) ? item.toolCalls : []).map((tool) => ({
        tool: tool.tool || "tool",
        input: tool.input,
        output: tool.output || "",
        durationMs: tool.durationMs ?? null,
        running: false,
      })),
      plan: null,
      approval: null,
      error: null,
    }));
    state.agent.chat.threadId = threadId;
    state.agent.chat.messages = messages;
    state.agent.chat.pendingApproval = null;
    state.agent.tab = "chat";
    renderAgentView();
  } catch (error) {
    showToast(`加载会话失败：${error.message}`, "error");
  }
}

/* --- config --- */

function agentConfigHtml() {
  const cfg = state.agent.config;
  if (!cfg) {
    return `<div class="card pad empty-state"><strong>正在加载 DeepAgent 配置…</strong></div>`;
  }
  const sites = state.snapshot?.sites || [];
  const linked = new Set(cfg.linkedSiteIds || []);
  const test = state.agent.testResult;
  const sync = state.agent.syncResult;
  const remote = state.agent.remote;
  const siteChecks = sites
    .map(
      (site) => `
      <label class="check-card">
        <input type="checkbox" data-agent-site="${esc(site.id)}" ${linked.has(site.id) ? "checked" : ""} />
        <span class="status-dot ${statusOf(site)}"></span>
        <span style="flex:1;min-width:0">${esc(site.name)} <span class="muted">#${esc(site.id)}</span></span>
        ${!site.hasToken ? `<span class="badge-soft" style="background:var(--warn-soft);color:var(--warn)">缺 Token</span>` : ""}
      </label>`
    )
    .join("");
  const testHtml = test
    ? test.loading
      ? `<div class="notice info">${LOCAL_MODE ? "正在测试模型接口…" : "正在连接 DeepAgent…"}</div>`
      : test.error
        ? `<div class="notice error">${esc(test.error)}</div>`
        : `<div class="notice success">
            ${LOCAL_MODE ? "模型连接成功" : "连接成功"}：${esc(test.data.health?.name || "deep-agent")} ${esc(test.data.health?.version || "")}
            · ready=${test.data.health?.ready === true ? "true" : "false"}
            ${LOCAL_MODE ? "· 模型接口可用" : `· 作用域${test.data.scopeConfigured ? "已生效" : "未配置"}`}
            ${test.data.remote?.lastError ? `<div style="margin-top:4px">lastError：${esc(test.data.remote.lastError)}</div>` : ""}
          </div>`
    : "";
  const remoteHtml = !LOCAL_MODE && remote
    ? `<div class="notice info" style="margin-bottom:10px">
        远端 ready=${remote.ready === true ? "true" : "false"} · work_mode=${esc(remote.config?.work_mode || "—")} · 模型 ${esc(remote.config?.model?.model || "—")}
        ${remote.lastError ? `<div style="margin-top:4px">lastError：${esc(remote.lastError)}</div>` : ""}
        <div style="margin-top:4px">模型参数已回填到下方表单，保存后才会写回 DeepAgent。</div>
      </div>`
    : "";
  const syncHtml = sync
    ? `<div class="notice ${sync.ready ? "success" : "warn"}" style="margin-top:10px">
        <strong>${LOCAL_MODE ? "本机工具已同步" : "同步完成"}</strong>${LOCAL_MODE ? "" : ` · bridge 源 ${esc(sync.bridgeSource.action)}`} · 外部工具 ${sync.tools.length} 个
        ${LOCAL_MODE ? "" : `<div style="margin-top:4px">bridge 地址：<span class="mono">${esc(sync.bridgeBaseUrl)}</span></div>`}
        <div style="margin-top:4px">${sync.sites
          .map(
            (site) =>
              `${esc(site.name)} (#${esc(site.siteId)})：${site.ok ? `${site.toolCount} 个工具` : `失败 ${esc(site.error || "")}`}`
          )
          .join("<br />")}</div>
        <div style="margin-top:4px">模型写入字段：${esc(sync.modelKeys.join(", ") || "无")}${sync.workMode ? ` · work_mode=${esc(sync.workMode)}` : ""}</div>
        ${sync.warnings?.length ? `<div style="margin-top:4px">${sync.warnings.map((w) => esc(w)).join("<br />")}</div>` : ""}
      </div>`
    : "";
  return `
    <form id="agentConfigForm" autocomplete="off">
      ${
        LOCAL_MODE
          ? `<div class="card pad">
              <div class="section-title">本机 DeepAgent</div>
              <p class="section-sub">内置在应用内的 Agent：直接调用下方模型接口，并用勾选的 MCP 站点作为工具；不依赖集群或外部 DeepAgent 服务。</p>
              <label class="check-row"><input id="agentEnabled" type="checkbox" ${cfg.enabled ? "checked" : ""} /> 启用本机 DeepAgent</label>
            </div>`
          : `<div class="card pad">
              <div class="section-title">DeepAgent 连接</div>
              <label class="check-row" style="margin-bottom:6px"><input id="agentEnabled" type="checkbox" ${cfg.enabled ? "checked" : ""} /> 启用 DeepAgent 接入</label>
              <div class="field">
                <label for="agentBaseUrl">DeepAgent 服务地址</label>
                <input id="agentBaseUrl" class="input mono" type="url" value="${esc(cfg.baseUrl)}" placeholder="http://127.0.0.1:5192" spellcheck="false" />
                <span class="hint">deep-agent 的 HTTP 地址（默认端口 5192）</span>
              </div>
              <div class="form-grid two">
                <div class="field">
                  <label for="agentScopeTenant">作用域租户</label>
                  <input id="agentScopeTenant" class="input" value="${esc(cfg.scopeTenant)}" maxlength="256" />
                </div>
                <div class="field">
                  <label for="agentScopeUser">作用域用户</label>
                  <input id="agentScopeUser" class="input" value="${esc(cfg.scopeUser)}" maxlength="256" />
                </div>
              </div>
              <div class="field">
                <label for="agentScopeSecret">作用域签名密钥（推荐）</label>
                <input id="agentScopeSecret" class="input mono" type="password" autocomplete="new-password" placeholder="${cfg.hasScopeSecret ? "已配置（留空保持不变）" : "与 DEEP_AGENT_SCOPE_SECRET 同值"}" />
                <span class="hint">控制台用它在每次请求时签发 10 分钟有效的 X-IKC-Agent-Scope。</span>
              </div>
              <div class="field">
                <label for="agentScopeToken">静态作用域 Token（备用）</label>
                <input id="agentScopeToken" class="input mono" type="password" autocomplete="new-password" placeholder="${cfg.hasScopeToken ? "已配置（留空保持不变）" : "未配置签名密钥时填写"}" />
              </div>
              <div class="field">
                <label for="agentGrantToken">X-IKC-Agent-Grant（可选）</label>
                <input id="agentGrantToken" class="input mono" type="password" autocomplete="new-password" placeholder="${cfg.hasGrantToken ? "已配置（留空保持不变）" : "仅经 BFF 工具需要"}" />
              </div>
              <div class="field">
                <label for="agentBridgeBaseUrl">控制台 bridge 地址（可选）</label>
                <input id="agentBridgeBaseUrl" class="input mono" type="url" value="${esc(cfg.bridgeBaseUrl)}" placeholder="留空：使用当前控制台访问地址" spellcheck="false" />
                <span class="hint">DeepAgent 服务需要能访问此地址的 /api/agent/mcp-bridge；跨容器/跨机部署时填写控制台可达地址。</span>
              </div>
            </div>`
      }

      <div class="card pad" style="margin-top:12px">
        <div class="section-title">模型参数 <span class="muted">${LOCAL_MODE ? "OpenAI 兼容接口 · 本机调用" : "留空保持远端值"}</span></div>
        ${LOCAL_MODE ? `<div class="field">
          <label for="agentMaxTurns">每次任务最大自动循环轮次</label>
          <input id="agentMaxTurns" class="input" type="number" min="1" max="10000" step="1" value="${cfg.maxTurns ?? 10000}" inputmode="numeric" />
          <span class="hint">默认 10000 轮；每轮调用模型，可能产生费用。审批后继续累计，可随时停止。每会话最多 1000 条近期记录，旧记录自动摘要压缩。</span>
        </div>
        <button class="btn secondary" type="button" data-action="config-import">导入站点 / 模型配置</button>` : ""}
        ${remoteHtml}
        <div class="field">
          <label for="agentModel">模型名称</label>
          <input id="agentModel" class="input mono" value="${esc(cfg.model.model)}" placeholder="${LOCAL_MODE ? "必填，如 gpt-4o / deepseek-chat" : "如 gpt-4o / deepseek-chat"}" spellcheck="false" />
        </div>
        <div class="field">
          <label for="agentModelBaseUrl">模型 Endpoint（OpenAI 兼容）</label>
          <input id="agentModelBaseUrl" class="input mono" type="url" value="${esc(cfg.model.baseUrl)}" placeholder="${LOCAL_MODE ? "必填，如 https://api.openai.com/v1" : "如 http://127.0.0.1:4000/v1"}" spellcheck="false" />
        </div>
        <div class="field">
          <label for="agentModelApiKey">模型 API Key</label>
          <input id="agentModelApiKey" class="input mono" type="password" autocomplete="new-password" placeholder="${cfg.model.hasApiKey ? "已配置（留空保持不变）" : "未配置"}" />
        </div>
        <div class="form-grid two">
          <div class="field">
            <label for="agentTemperature">temperature</label>
            <input id="agentTemperature" class="input" type="number" min="0" max="2" step="0.1" value="${cfg.model.temperature ?? ""}" placeholder="${LOCAL_MODE ? "默认 0.7" : "0.1"}" inputmode="decimal" />
          </div>
          <div class="field">
            <label for="agentMaxTokens">max_tokens</label>
            <input id="agentMaxTokens" class="input" type="number" min="1" max="1000000" step="1" value="${cfg.model.maxTokens ?? ""}" placeholder="${LOCAL_MODE ? "默认 2048" : "8192"}" inputmode="numeric" />
          </div>
        </div>
        <div class="form-grid two">
          <div class="field">
            <label for="agentIgnoreTls">忽略模型 TLS 校验</label>
            <select id="agentIgnoreTls" class="select">
              ${LOCAL_MODE ? "" : `<option value="" ${cfg.model.ignoreTls === null ? "selected" : ""}>跟随远端</option>`}
              <option value="false" ${(LOCAL_MODE ? cfg.model.ignoreTls !== true : cfg.model.ignoreTls === false) ? "selected" : ""}>关闭（校验）</option>
              <option value="true" ${cfg.model.ignoreTls === true ? "selected" : ""}>开启（跳过）</option>
            </select>
          </div>
          <div class="field">
            <label for="agentWorkMode">工作模式</label>
            <select id="agentWorkMode" class="select">
              ${LOCAL_MODE ? "" : `<option value="" ${cfg.workMode === "" ? "selected" : ""}>跟随远端</option>`}
              <option value="auto" ${(LOCAL_MODE ? cfg.workMode !== "approval" : cfg.workMode === "auto") ? "selected" : ""}>auto</option>
              <option value="approval" ${cfg.workMode === "approval" ? "selected" : ""}>approval</option>
              ${LOCAL_MODE ? "" : `<option value="plan" ${cfg.workMode === "plan" ? "selected" : ""}>plan</option>`}
            </select>
          </div>
        </div>
        <div class="field">
          <label for="agentExtraBody">extra_body（JSON 对象，可选）</label>
          <textarea id="agentExtraBody" class="textarea mono" placeholder='如 {"enable_thinking": false}'>${esc(cfg.model.extraBody ? JSON.stringify(cfg.model.extraBody) : "")}</textarea>
          <span class="hint">非标准 OpenAI 兼容参数，原样并入模型请求体顶层。</span>
        </div>
      </div>

      <div class="card pad" style="margin-top:12px">
        <div class="section-title">MCP 接入 <span class="muted">每个站点生成 2 个外部工具</span></div>
        <p class="section-sub">同步后 DeepAgent 可用 <code>lanops_站点ID</code> 调用任意 MCP 工具，用 <code>lanops_站点ID_tools</code> 查看 inputSchema；${
          LOCAL_MODE ? "工具由本机 App 直接调用 MCP 站点，不经过集群服务。" : "调用经控制台 bridge 转发并鉴权。"
        }</p>
        <div class="check-grid">${siteChecks || `<div class="muted">暂无站点</div>`}</div>
      </div>

      <div id="agentTestResult" style="margin-top:12px">${testHtml}</div>
      <div id="agentSyncResult">${syncHtml}</div>
      <div class="form-actions" style="margin-bottom:10px">
        <button class="btn secondary" type="button" data-action="agent-test">${LOCAL_MODE ? "测试模型" : "测试连接"}</button>
        ${LOCAL_MODE ? "" : `<button class="btn secondary" type="button" data-action="agent-remote">读取远端配置</button>`}
      </div>
      <div class="form-actions" style="margin-bottom:10px">
        <button class="btn secondary" type="submit">保存配置</button>
        <button class="btn primary" type="button" data-action="agent-sync">保存并同步 MCP</button>
      </div>
    </form>
  `;
}

function readAgentConfigForm() {
  const value = (id) => $(`#${id}`)?.value.trim() ?? "";
  const patch = {
    enabled: $("#agentEnabled")?.checked === true,
    workMode: value("agentWorkMode"),
    linkedSiteIds: $$("[data-agent-site]:checked").map((el) => el.dataset.agentSite),
    model: {
      model: value("agentModel"),
      baseUrl: value("agentModelBaseUrl"),
    },
  };
  if (!LOCAL_MODE) {
    patch.baseUrl = value("agentBaseUrl");
    patch.bridgeBaseUrl = value("agentBridgeBaseUrl");
    patch.scopeTenant = value("agentScopeTenant");
    patch.scopeUser = value("agentScopeUser");
    const secretFields = [
      ["agentScopeSecret", "scopeSecret"],
      ["agentScopeToken", "scopeToken"],
      ["agentGrantToken", "grantToken"],
    ];
    for (const [id, key] of secretFields) {
      const v = value(id);
      if (v) patch[key] = v;
    }
  }
  const modelApiKey = value("agentModelApiKey");
  if (LOCAL_MODE) {
    patch.maxTurns = Number(value("agentMaxTurns"));
    if (!Number.isInteger(patch.maxTurns) || patch.maxTurns < 1 || patch.maxTurns > 10000) {
      throw new Error("最大循环轮次必须是 1 ~ 10000 的整数");
    }
  }
  if (modelApiKey) patch.model.apiKey = modelApiKey;

  const tempRaw = value("agentTemperature");
  if (tempRaw === "") patch.model.temperature = null;
  else {
    const n = Number(tempRaw);
    if (!Number.isFinite(n) || n < 0 || n > 2) throw new Error("temperature 必须在 0 ~ 2 之间");
    patch.model.temperature = n;
  }
  const maxRaw = value("agentMaxTokens");
  if (maxRaw === "") patch.model.maxTokens = null;
  else {
    const n = Number(maxRaw);
    if (!Number.isInteger(n) || n < 1 || n > 1000000) {
      throw new Error("max_tokens 必须是 1 ~ 1000000 的整数");
    }
    patch.model.maxTokens = n;
  }
  const ignoreTlsRaw = value("agentIgnoreTls");
  patch.model.ignoreTls = ignoreTlsRaw === "" ? null : ignoreTlsRaw === "true";
  const extraRaw = value("agentExtraBody");
  if (extraRaw === "") patch.model.extraBody = null;
  else {
    let parsed;
    try {
      parsed = JSON.parse(extraRaw);
    } catch {
      throw new Error("extra_body 不是合法 JSON");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("extra_body 必须是 JSON 对象");
    }
    patch.model.extraBody = parsed;
  }
  return patch;
}

async function saveAgentConfig({ silent = false } = {}) {
  let patch;
  try {
    patch = readAgentConfigForm();
  } catch (error) {
    showToast(error.message, "error");
    return false;
  }
  state.agent.busy = true;
  try {
    const data = await api("/api/deepagent", { method: "PUT", body: patch });
    state.agent.config = data.config;
    state.agent.loaded = true;
    if (!silent) showToast("DeepAgent 配置已保存", "success");
    return true;
  } catch (error) {
    showToast(`保存失败：${error.message}`, "error");
    return false;
  } finally {
    state.agent.busy = false;
  }
}

async function agentTestConnection(saveFirst = true) {
  if (saveFirst && !(await saveAgentConfig({ silent: true }))) return;
  state.agent.testResult = { loading: true };
  renderAgentBody();
  try {
    const data = await api("/api/deepagent/test", { method: "POST", body: {} });
    state.agent.testResult = { data };
  } catch (error) {
    state.agent.testResult = { error: error.message };
  }
  renderAgentBody();
}

function fillRemoteIntoForm(remote) {
  const model = remote?.config?.model || {};
  if ($("#agentModel")) $("#agentModel").value = model.model ?? "";
  if ($("#agentModelBaseUrl")) $("#agentModelBaseUrl").value = model.base_url ?? "";
  if ($("#agentTemperature")) $("#agentTemperature").value = model.temperature ?? "";
  if ($("#agentMaxTokens")) $("#agentMaxTokens").value = model.max_tokens ?? "";
  if ($("#agentIgnoreTls")) {
    $("#agentIgnoreTls").value =
      typeof model.ignore_tls === "boolean" ? String(model.ignore_tls) : "";
  }
  if ($("#agentExtraBody")) {
    $("#agentExtraBody").value = model.extra_body ? JSON.stringify(model.extra_body) : "";
  }
  if ($("#agentWorkMode")) $("#agentWorkMode").value = remote?.config?.work_mode || "";
}

async function agentLoadRemote(saveFirst = true) {
  if (saveFirst && !(await saveAgentConfig({ silent: true }))) return;
  try {
    const data = await api("/api/deepagent/remote");
    state.agent.remote = data;
    state.agent.testResult = { data: { health: data.health, remote: { ready: data.ready, lastError: data.lastError } } };
    renderAgentBody();
    fillRemoteIntoForm(data);
    showToast("已读取 DeepAgent 远端配置", "success");
  } catch (error) {
    state.agent.testResult = { error: error.message };
    renderAgentBody();
    showToast(`读取远端配置失败：${error.message}`, "error");
  }
}

async function agentSync(saveFirst = true) {
  if (saveFirst && !(await saveAgentConfig({ silent: true }))) return;
  state.agent.syncResult = null;
  renderAgentBody();
  showToast("正在同步 MCP 工具到 DeepAgent…");
  try {
    const data = await api("/api/deepagent/sync", { method: "POST", body: {} });
    state.agent.syncResult = data;
    state.agent.testResult = {
      data: {
        health: { name: "deep-agent", ready: data.ready },
        scopeConfigured: true,
        remote: { ready: data.ready, lastError: data.lastError },
      },
    };
    renderAgentBody();
    showToast(
      data.sites.some((site) => !site.ok)
        ? "同步完成，但有站点工具列表获取失败"
        : `已同步 ${data.tools.length} 个外部工具到 DeepAgent`,
      data.sites.some((site) => !site.ok) ? "" : "success"
    );
  } catch (error) {
    showToast(`同步失败：${error.message}`, "error");
  }
}

/* --- sessions --- */

async function loadAgentSessions() {
  if (state.agent.sessions.loading) return;
  state.agent.sessions.loading = true;
  state.agent.sessions.error = null;
  if (state.view === "agent" && state.agent.tab === "sessions") renderAgentBody();
  try {
    const data = await api("/api/deepagent/sessions?limit=50");
    state.agent.sessions.items = Array.isArray(data.sessions) ? data.sessions : [];
    state.agent.sessions.loaded = true;
  } catch (error) {
    state.agent.sessions.error = error.message;
  } finally {
    state.agent.sessions.loading = false;
    if (state.view === "agent" && state.agent.tab === "sessions") renderAgentBody();
  }
}

function agentSessionsHtml() {
  const sessions = state.agent.sessions;
  const body = sessions.loading && !sessions.loaded
    ? `<div class="card pad empty-state"><strong>正在加载会话…</strong></div>`
    : sessions.error
      ? `<div class="notice error">${esc(sessions.error)}</div>`
      : sessions.items.length === 0
        ? `<div class="card pad empty-state"><strong>暂无会话</strong>在“对话”页发送消息后会出现在这里。</div>`
        : sessions.items
            .map(
              (session) => `
              <div class="session-card">
                <div class="row between">
                  <span class="mono" style="font-size:12px;font-weight:600">${esc(session.threadId)}</span>
                  <span class="pill muted">${session.messageCount ?? 0} 条</span>
                </div>
                <div class="session-preview">${esc(session.preview || "（无预览）")}</div>
                <div class="row between">
                  <span class="muted" style="font-size:11px">${esc(fmtIso(session.updatedAt))}</span>
                  <div class="row" style="gap:6px">
                    <button class="btn sm danger-soft" type="button" data-action="agent-session-delete" data-thread="${esc(session.threadId)}">删除</button>
                    <button class="btn sm primary" type="button" data-action="agent-session-open" data-thread="${esc(session.threadId)}">打开</button>
                  </div>
                </div>
              </div>`
            )
            .join("");
  return `
    <div class="row between" style="margin-bottom:10px">
      <span class="muted" style="font-size:12px">DeepAgent 会话历史（当前作用域）</span>
      <button class="btn sm secondary" type="button" data-action="agent-refresh-sessions">${icon("refresh", 13)} 刷新</button>
    </div>
    ${body}
  `;
}

async function deleteAgentSession(threadId) {
  const ok = await confirmSheet({
    title: "删除会话",
    message: `删除 DeepAgent 会话 ${threadId}？`,
    confirmText: "删除",
    danger: true,
  });
  if (!ok) return;
  try {
    await api(`/api/deepagent/sessions/${encodeURIComponent(threadId)}`, { method: "DELETE" });
    await loadAgentSessions();
    showToast("会话已删除", "success");
  } catch (error) {
    showToast(`删除失败：${error.message}`, "error");
  }
}

/* ---------- events ---------- */

async function handleAction(action, target) {
  if (action === "logout") return logout("");
  if (action === "open-site") return openSite(target.dataset.site, "overview");
  if (action === "open-site-config") return openSite(target.dataset.site, "config");
  if (action === "refresh-site") return void refreshSite(target.dataset.site);
  if (action === "open-page") {
    state.view = target.dataset.page;
    renderView();
    if (state.view === "audit") void loadAudit();
    return;
  }
  if (action === "back-more") {
    state.view = "more";
    renderView();
    return;
  }
  if (action === "audit-refresh") return void loadAudit();
  if (action === "import-local") {
    return void importLocalTokens(target.dataset.overwrite === "1");
  }
  if (action === "add-node") return openAddNodeSheet();
  if (action === "switch-server") {
    if (window.AndroidShell?.openSetup) window.AndroidShell.openSetup();
    return;
  }
  if (action === "open-agent-config") {
    state.view = "agent";
    state.agent.tab = "config";
    renderView();
    void ensureAgentConfig();
    return;
  }

  // overlay
  if (action === "site-tab") {
    if (!state.site) return;
    state.site.tab = target.dataset.tab;
    renderOverlay();
    ensureSiteTabData(state.site.tab);
    return;
  }
  if (action === "site-refresh") {
    if (!state.site) return;
    const siteId = state.site.siteId;
    await refreshSite(siteId);
    if (state.site) renderSiteBody();
    return;
  }
  if (action === "file-open") {
    if (target.dataset.dir === "1") void loadSiteFiles(target.dataset.path);
    else void loadSiteFile(target.dataset.path);
    return;
  }
  if (action === "file-up") {
    if (!state.site) return;
    const site = siteById(state.site.siteId);
    if (!site) return;
    const current = state.site.files?.path || site.workspace;
    const parent = parentPosix(current);
    if (!isUnderWorkspace(parent, site.workspace) || parent === current) {
      showToast("已到工作区根目录");
      return;
    }
    return void loadSiteFiles(parent);
  }
  if (action === "file-workspace") {
    const site = state.site ? siteById(state.site.siteId) : null;
    if (site) void loadSiteFiles(site.workspace);
    return;
  }
  if (action === "site-jobs-refresh") return void loadSiteJobs();
  if (action === "site-job-filter") {
    if (!state.site) return;
    state.site.jobFilter = target.dataset.filter;
    renderSiteBody();
    return;
  }
  if (action === "site-job-view") {
    if (state.site) void openJobSheet(state.site.siteId, target.dataset.job);
    return;
  }
  if (action === "site-job-cancel") {
    if (state.site) void cancelJobById(state.site.siteId, target.dataset.job, { refresh: "site" });
    return;
  }
  if (action === "sheet-job-cancel") {
    const jobState = state.sheet.job;
    if (jobState) {
      void cancelJobById(jobState.siteId, jobState.jobId, {
        refresh: state.view === "tasks" ? "tasks" : state.site ? "site" : undefined,
        reopenJobSheet: true,
      });
    }
    return;
  }
  if (action === "site-tools-refresh") return void refreshSiteTools();
  if (action === "site-delete") return void deleteCustomSite();
  if (action === "site-test") return void testSiteConfig();

  // tasks
  if (action === "task-filter") {
    state.tasks.filter = target.dataset.filter;
    updateTasksDom();
    return;
  }
  if (action === "task-refresh") return void loadTasks();
  if (action === "task-open") {
    return void openJobSheet(target.dataset.site, target.dataset.job);
  }
  if (action === "task-cancel") {
    return void cancelJobById(target.dataset.site, target.dataset.job, { refresh: "tasks" });
  }

  // batch
  if (action === "batch-preset") {
    const input = $("#batchCommand");
    if (input) input.value = target.dataset.command || "";
    $$('[data-action="batch-preset"]').forEach((el) => el.classList.toggle("is-active", el === target));
    return;
  }
  if (action === "batch-select") {
    state.batch.activeId = target.dataset.job;
    updateBatchResults();
    return;
  }
  if (action === "batch-refresh") return void loadBatchJobs();

  // agent
  if (action === "agent-subtab") {
    if (target.dataset.tab !== "chat" && state.agent.chat.abort) {
      state.agent.chat.abort.abort();
      state.agent.chat.abort = null;
      state.agent.chat.streaming = false;
    }
    state.agent.tab = target.dataset.tab;
    renderAgentView();
    if (state.agent.tab === "sessions") void loadAgentSessions();
    if (state.agent.tab === "config") void ensureAgentConfig();
    return;
  }
  if (action === "agent-new-chat") {
    if (state.agent.chat.streaming) return showToast("请先停止当前任务，再开始新对话");
    if (state.agent.chat.abort) state.agent.chat.abort.abort();
    state.agent.chat = {
      threadId: "",
      messages: [],
      streaming: false,
      abort: null,
      workMode: state.agent.chat.workMode,
      pendingApproval: null,
      nextId: state.agent.chat.nextId,
    };
    renderAgentView();
    return;
  }
  if (action === "agent-send") return void sendAgentMessage();
  if (action === "agent-stop") {
    state.agent.chat.abort?.abort();
    return;
  }
  if (action === "agent-memory") {
    if (!state.agent.chat.threadId) return showToast("发送消息后开始保存会话记忆");
    try {
      const data = await api(`/api/deepagent/sessions/${encodeURIComponent(state.agent.chat.threadId)}`);
      const memory = data.memory;
      openSheet({ title: "本会话记忆", bodyHtml: `<p>近期记录 ${memory?.recentCount || 0} / 1000 · 已压缩 ${memory?.compressedCount || 0} 条</p><pre>${esc(memory?.summary || "尚无压缩摘要")}</pre>` });
    } catch (error) {
      showToast(`读取记忆失败：${error.message}`, "error");
    }
    return;
  }
  if (action === "agent-approve") return void respondApproval(true);
  if (action === "agent-reject") return void respondApproval(false);
  if (action === "agent-test") return void agentTestConnection(true);
  if (action === "config-import") return openConfigImport();
  if (action === "config-import-apply") return void applyConfigImport(target);
  if (action === "agent-remote") return void agentLoadRemote(true);
  if (action === "agent-sync") return void agentSync(true);
  if (action === "agent-refresh-sessions") return void loadAgentSessions();
  if (action === "agent-session-open") return void loadAgentSession(target.dataset.thread);
  if (action === "agent-session-delete") return void deleteAgentSession(target.dataset.thread);
}

document.addEventListener("click", (event) => {
  const tabBtn = event.target.closest("#tabbar [data-tab]");
  if (tabBtn) {
    setTab(tabBtn.dataset.tab);
    return;
  }
  if (event.target.closest("[data-overlay-close]")) {
    closeOverlay();
    return;
  }
  if (event.target.closest("[data-sheet-close]")) {
    closeSheet(false);
    return;
  }
  const sheetOk = event.target.closest("[data-sheet-ok]");
  if (sheetOk) {
    const resolver = state.sheet.resolver;
    state.sheet.resolver = null;
    $("#sheet").hidden = true;
    if (resolver) resolver(true);
    return;
  }
  const actionEl = event.target.closest("[data-action]");
  if (actionEl) {
    event.preventDefault();
    void handleAction(actionEl.dataset.action, actionEl);
  }
});

document.addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.target;
  if (form.id === "loginForm") return void submitLogin();
  if (form.id === "siteCommandForm") return void submitSiteCommand();
  if (form.id === "siteFilesForm") {
    const path = $("#siteFilesPath")?.value.trim() || "";
    if (!path) return showToast("请输入要浏览的路径", "error");
    return void loadSiteFiles(path);
  }
  if (form.id === "siteToolForm") return void submitSiteToolCall();
  if (form.id === "siteConfigForm") return void saveSiteConfig();
  if (form.id === "batchForm") return void runBatchForm();
  if (form.id === "configSettingsForm") return void saveSettingsForm();
  if (form.id === "addNodeForm") return void submitAddNodeForm();
  if (form.id === "agentConfigForm") {
    void saveAgentConfig().then((ok) => {
      if (ok) renderAgentBody();
    });
    return;
  }
});

document.addEventListener("change", (event) => {
  const target = event.target;
  if (target.id === "configImportFile") return void readConfigImportFile(target.files?.[0]);
  if (target.id === "siteToolSelect" && state.site) {
    const site = siteById(state.site.siteId);
    if (!site) return;
    state.site.selectedTool = target.value;
    const argsEl = $("#siteToolArgs");
    if (argsEl) argsEl.value = JSON.stringify(defaultArgsFor(target.value, site), null, 2);
    return;
  }
  if (target.id === "taskSiteFilter") {
    state.tasks.siteId = target.value;
    updateTasksDom();
    return;
  }
  if (target.id === "taskAuto") {
    state.tasks.auto = target.checked;
    if (state.tasks.auto) scheduleTaskPolling();
    else stopTaskPolling();
    updateTasksDom();
    return;
  }
  if (target.id === "agentChatWorkMode") {
    state.agent.chat.workMode = target.value;
  }
});

document.addEventListener("input", (event) => {
  const target = event.target;
  if (target.id === "taskSearch") {
    state.tasks.search = target.value;
    updateTasksDom();
    return;
  }
  if (target.id === "agentInput") {
    state.agent.chat.draft = target.value;
    target.style.height = "auto";
    target.style.height = `${Math.min(120, target.scrollHeight)}px`;
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    if (!$("#sheet").hidden) closeSheet(false);
    else if (!overlay().hidden) closeOverlay();
  }
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && event.target.id === "agentInput") {
    event.preventDefault();
    void sendAgentMessage();
  }
});

$("#refreshBtn")?.addEventListener("click", handleRefreshButton);

function init() {
  if (LOCAL_MODE) {
    state.token = "local-app";
    state.peer = "本机";
    void enterConsole();
  } else {
    renderLogin("");
  }
  // Android WebView 返回键优先关闭弹层（由原生注入调用）。
  window.__mobileBack = () => {
    if (!$("#sheet").hidden) {
      closeSheet(false);
      return true;
    }
    if (!overlay().hidden) {
      closeOverlay();
      return true;
    }
    if (["config", "audit"].includes(state.view)) {
      state.view = "more";
      renderView();
      return true;
    }
    if (state.view !== "overview") {
      setTab("overview");
      return true;
    }
    return false;
  };
}

init();
