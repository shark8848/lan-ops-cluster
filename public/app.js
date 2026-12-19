const $ = (selector, root = document) => root.querySelector(selector);

const viewEl = $("#view");
const mainNav = $("#mainNav");
const refreshBtn = $("#refreshBtn");
const liveStateEl = $("#liveState");
const drawerLayer = $("#drawerLayer");
const drawerTitle = $("#drawerTitle");
const drawerStatus = $("#drawerStatus");
const drawerSub = $("#drawerSub");
const drawerTabs = $("#drawerTabs");
const drawerBody = $("#drawerBody");
const modalLayer = $("#modalLayer");
const modalTitle = $("#modalTitle");
const modalBody = $("#modalBody");
const modalActions = $("#modalActions");
const modalBackdrop = $("#modalBackdrop");
const modalCard = $(".modal-card");
const toastStack = $("#toastStack");
const logoutBtn = $("#logoutBtn");

const MUTATING_TOOLS = new Set([
  "run_command",
  "write_file",
  "cancel_job",
  "stage_release",
  "activate_release",
]);

const ACTIVE_JOB_STATUSES = new Set(["queued", "running", "pending", "started", "created"]);

const DRAWER_TABS = [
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
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  server: '<rect x="2" y="3" width="20" height="7" rx="2"/><rect x="2" y="14" width="20" height="7" rx="2"/><path d="M6 6.5h.01M6 17.5h.01"/>',
  terminal: '<path d="M4 17l6-5-6-5"/><path d="M12 19h8"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  disk: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/><path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3"/>',
  alert: '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/>',
  arrowUp: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
};

function icon(name, size = 15) {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ""}</svg>`;
}

const state = {
  snapshot: null,
  view: "overview",
  loading: false,
  drawer: null,
  auditEntries: [],
  auditLoading: false,
  auditLoaded: false,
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
  },
  taskPollTimer: null,
  taskDetailTimer: null,
  taskModal: null,
  batchJobs: [],
  batchActiveId: null,
  batchPollTimer: null,
  batchPollTarget: null,
  adminToken: null,
  adminPeer: null,
  sseAbort: null,
  sseReconnectTimer: null,
};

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

async function api(path, options = {}) {
  const init = {
    method: options.method || "GET",
    headers: {},
  };
  if (state.adminToken) {
    init.headers.Authorization = `Bearer ${state.adminToken}`;
  }
  if (options.body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(options.body);
  }
  let response;
  try {
    response = await fetch(path, { ...init, credentials: "omit", cache: "no-store" });
  } catch {
    throw new Error("无法连接监管服务，请确认服务仍在运行");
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
    error.code = payload?.error?.code || "UNAUTHORIZED";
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

function showToast(message, type = "info") {
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  toastStack.appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

let modalResolver = null;

function showConfirm({ title, message, detail = "", confirmText = "确认", cancelText = "取消", danger = false }) {
  return new Promise((resolve) => {
    clearTaskDetailTimer();
    state.taskModal = null;
    modalCard.classList.remove("is-wide");
    modalLayer.dataset.kind = "confirm";
    modalTitle.textContent = title;
    modalBody.innerHTML = `<p>${esc(message)}</p>${detail ? `<pre>${esc(detail)}</pre>` : ""}`;
    modalActions.innerHTML = `
      <button class="btn btn-secondary" type="button" data-modal="cancel">${esc(cancelText)}</button>
      <button class="btn ${danger ? "btn-danger" : "btn-primary"}" type="button" data-modal="ok">${esc(confirmText)}</button>
    `;
    modalLayer.hidden = false;
    document.body.classList.add("modal-open");
    modalResolver = resolve;
    modalActions.querySelector('[data-modal="cancel"]')?.focus();
  });
}

function closeModal(result) {
  if (modalLayer.hidden) return;
  clearTaskDetailTimer();
  state.taskModal = null;
  modalLayer.hidden = true;
  delete modalLayer.dataset.kind;
  modalCard.classList.remove("is-wide");
  document.body.classList.remove("modal-open");
  const resolver = modalResolver;
  modalResolver = null;
  if (resolver) resolver(result);
}

function clearTaskDetailTimer() {
  if (state.taskDetailTimer) {
    clearTimeout(state.taskDetailTimer);
    state.taskDetailTimer = null;
  }
}

function setLiveState(mode) {
  const text = $(".live-text", liveStateEl);
  liveStateEl.classList.remove("is-live", "is-reconnecting");
  if (mode === "live") {
    liveStateEl.classList.add("is-live");
    if (text) text.textContent = "实时同步";
  } else if (mode === "reconnecting") {
    liveStateEl.classList.add("is-reconnecting");
    if (text) text.textContent = "重连中";
  } else if (text) {
    text.textContent = "连接中";
  }
}

function loginLayoutHtml(message) {
  return `
    <main class="login-layout">
      <section class="login-story">
        <div class="brand">
          <span class="brand-mark">L</span>
          <span>LAN</span>
          <span class="brand-light">/ OPS CLUSTER</span>
        </div>
        <div>
          <p class="eyebrow">YOUR INFRASTRUCTURE. YOUR CONTROL.</p>
          <h1>管理每一个节点，<br />看清每一个任务。</h1>
          <p class="story-text">统一配置、巡检与运维内网 MCP 节点。<br />接入、任务与审计，在同一个控制台完成。</p>
          <div class="story-tags"><span>HTTPS</span><span>MCP</span><span>CLUSTER</span></div>
        </div>
        <p class="story-footer">LAN Ops Cluster <span>Management Portal / 0.1</span></p>
      </section>
      <section class="login-panel">
        <form id="login-form" autocomplete="off">
          <span class="section-number">01 / ADMIN ACCESS</span>
          <h2>登录管理控制台</h2>
          <p class="login-lead">使用独立管理员 Token，不接受节点 MCP Token。</p>
          <div class="notice" id="login-error" role="alert" ${message ? "" : "hidden"}>${esc(message)}</div>
          <label>管理员 Token
            <input id="login-token" name="token" type="password" autocomplete="off" required placeholder="输入 admin-token 文件中的凭据" />
          </label>
          <button class="primary full" id="login-submit" type="submit" disabled>进入控制台 →</button>
          <div class="login-hint">
            <strong>仅保存在当前页面内存中</strong>
            <p>凭据不会写入浏览器存储。刷新页面或退出登录后需重新输入。</p>
          </div>
          <p class="tiny">首次使用？管理员 Token 位于服务器 <code>data/admin-token</code> 文件（权限 0600），可通过 <code>LAN_OPS_ADMIN_TOKEN</code> 环境变量覆盖。</p>
        </form>
      </section>
    </main>
  `;
}

function showLoginError(message) {
  const el = $("#login-error");
  if (!el) return;
  if (message) {
    el.textContent = message;
    el.hidden = false;
  } else {
    el.textContent = "";
    el.hidden = true;
  }
}

function renderLoginView(message = "") {
  document.body.classList.add("is-login");
  state.adminToken = null;
  state.adminPeer = null;
  state.snapshot = null;
  viewEl.innerHTML = loginLayoutHtml(message);
  document.title = "LAN Ops Cluster · 管理控制台";
  setTimeout(() => $("#login-token")?.focus(), 30);
}

async function submitLogin() {
  const input = $("#login-token");
  const button = $("#login-submit");
  const token = input?.value.trim() || "";
  if (!token) {
    showLoginError("请输入管理员 Token");
    return;
  }
  if (button) {
    button.dataset.loading = "1";
    button.disabled = true;
    button.textContent = "验证中…";
  }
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
      if (document.body.contains(input)) {
        showLoginError(
          payload?.error?.message ||
            (response.status === 401 ? "管理员 Token 无效" : `验证失败（HTTP ${response.status}）`)
        );
        input.focus();
        input.select();
      }
      return;
    }
    if (!document.body.contains(input)) return;
    state.adminToken = token;
    state.adminPeer = payload.data?.peer_ip || null;
    input.value = "";
    await enterConsole();
  } catch {
    if (document.body.contains(input)) showLoginError("无法连接监管服务，请确认服务仍在运行");
  } finally {
    if (button && document.body.contains(button)) {
      delete button.dataset.loading;
      button.textContent = "进入控制台 →";
      button.disabled = !input?.value.trim();
    }
  }
}

async function enterConsole() {
  document.body.classList.remove("is-login");
  state.view = "overview";
  viewEl.innerHTML = `<div class="card card-pad empty-state"><strong>正在加载集群状态…</strong>请稍候</div>`;
  updateHeader();
  stopSse();
  try {
    const snapshot = await api("/api/overview");
    applySnapshot(snapshot);
  } catch (error) {
    if (error.status === 401) return;
    viewEl.innerHTML = `<div class="card card-pad"><div class="notice error">${icon("alert", 15)} <span>加载失败：${esc(error.message)}</span></div></div>`;
    showToast(`加载失败：${error.message}`, "error");
  }
  connectSse();
}

function logoutSession(message = "") {
  stopSse();
  stopTaskPolling();
  if (state.batchPollTimer) {
    clearTimeout(state.batchPollTimer);
    state.batchPollTimer = null;
  }
  state.batchPollTarget = null;
  clearTaskDetailTimer();
  state.taskModal = null;
  modalResolver = null;
  modalLayer.hidden = true;
  delete modalLayer.dataset.kind;
  modalCard.classList.remove("is-wide");
  document.body.classList.remove("modal-open");
  drawerLayer.hidden = true;
  document.body.classList.remove("drawer-open");
  state.drawer = null;
  state.view = "overview";
  state.batchJobs = [];
  state.batchActiveId = null;
  state.auditEntries = [];
  state.auditLoaded = false;
  state.tasks = {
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
  };
  renderLoginView(message);
}

function handleUnauthorized() {
  if (document.body.classList.contains("is-login")) return;
  logoutSession("管理员授权已失效，请重新登录。");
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
  return d.toLocaleTimeString("zh-CN", { hour12: false });
}

function fmtDateTime(ts) {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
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
  if (arr.length === 0) return "—";
  return arr.slice(0, 3).map((v) => (typeof v === "number" ? v.toFixed(2) : "—")).join(" / ");
}

function jobCreatedMs(created) {
  if (typeof created !== "number" || !Number.isFinite(created)) return 0;
  return created < 1e12 ? created * 1000 : created;
}

function fmtCreated(created) {
  const ms = jobCreatedMs(created);
  return ms > 0 ? fmtDateTime(ms) : "—";
}

function isActiveJobStatus(status) {
  return ACTIVE_JOB_STATUSES.has(String(status ?? "").toLowerCase());
}

function jobStatusLabel(status) {
  const value = String(status ?? "unknown").toLowerCase();
  const labels = {
    queued: "排队中",
    running: "执行中",
    pending: "等待中",
    started: "执行中",
    created: "已创建",
    succeeded: "成功",
    success: "成功",
    done: "成功",
    completed: "成功",
    failed: "失败",
    error: "错误",
    timeout: "超时",
    cancelled: "已取消",
    canceled: "已取消",
  };
  return labels[value] || String(status ?? "未知");
}

function jobStatusPill(status) {
  return `<span class="pill ${jobStatusClass(status)}">${esc(jobStatusLabel(status))}</span>`;
}

function jobAgeText(created) {
  const ms = jobCreatedMs(created);
  if (ms <= 0) return "";
  return `已运行 ${fmtDuration(Math.max(0, Date.now() - ms))}`;
}

function statusOf(site) {
  if (!site.enabled) return "disabled";
  if (!site.runtime.lastCheckAt) return "pending";
  return site.runtime.online ? "online" : "offline";
}

function statusPill(site) {
  const st = statusOf(site);
  if (st === "online") return '<span class="pill online">在线</span>';
  if (st === "offline") return '<span class="pill offline">离线</span>';
  if (st === "disabled") return '<span class="pill muted">已停用</span>';
  return '<span class="pill pending">待巡检</span>';
}

function statusLabel(st) {
  if (st === "online") return "在线";
  if (st === "offline") return "离线";
  if (st === "disabled") return "已停用";
  return "待巡检";
}

function sparklineSvg(history, width = 150, height = 36) {
  const samples = Array.isArray(history) ? history.slice(-60) : [];
  if (samples.length === 0) {
    return `<svg class="sparkline" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true"><line x1="4" y1="${height - 5}" x2="${width - 4}" y2="${height - 5}" stroke="#dbe2ee" stroke-width="1.5" stroke-dasharray="3 3"/></svg>`;
  }
  const pad = 4;
  const maxLatency = Math.max(1, ...samples.map((s) => (typeof s.latencyMs === "number" ? s.latencyMs : 0)));
  const stepX = samples.length > 1 ? (width - pad * 2) / (samples.length - 1) : 0;
  let path = "";
  let penDown = false;
  let dots = "";
  samples.forEach((sample, index) => {
    const x = pad + stepX * index;
    if (sample.ok) {
      const ratio = Math.min(1, Math.max(0, (sample.latencyMs || 0) / maxLatency));
      const y = pad + (1 - ratio) * (height - pad * 2);
      path += `${penDown ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)} `;
      penDown = true;
    } else {
      penDown = false;
      dots += `<circle cx="${x.toFixed(1)}" cy="${height - pad}" r="2.2" fill="#ef4444"/>`;
    }
  });
  return `<svg class="sparkline" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">
    <line x1="${pad}" y1="${height - pad}" x2="${width - pad}" y2="${height - pad}" stroke="#e4e8f0" stroke-width="1"/>
    ${path ? `<path d="${path}" fill="none" stroke="#2563eb" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>` : ""}
    ${dots}
  </svg>`;
}

function siteById(id) {
  return state.snapshot?.sites?.find((site) => site.id === id) || null;
}

function updateHeader() {
  document.querySelectorAll("[data-nav]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.nav === state.view);
  });
  refreshBtn.disabled = state.loading;
  refreshBtn.classList.toggle("is-loading", state.loading);
}

function applySnapshot(snapshot, { render = true } = {}) {
  state.snapshot = snapshot;
  updateHeader();
  const drawerSite = state.drawer ? siteById(state.drawer.siteId) : null;
  if (drawerSite) {
    updateDrawerHeader(drawerSite);
    if (state.drawer.tab === "overview") renderDrawerBody();
  }
  if (!render) return;
  if (state.view === "overview") renderOverview();
}

function renderOverview() {
  const snapshot = state.snapshot;
  if (!snapshot) {
    viewEl.innerHTML = `<div class="card card-pad empty-state"><strong>正在加载集群状态…</strong>请稍候</div>`;
    return;
  }
  const { cluster, sites, availableTools } = snapshot;
  const kpis = `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">${icon("server", 14)} 在线站点</div>
        <div class="kpi-value">${cluster.online}<small>/ ${cluster.enabled}</small></div>
        <div class="kpi-sub">共 ${cluster.total} 个站点${cluster.disabled ? ` · ${cluster.disabled} 个停用` : ""}${cluster.offline ? ` · ${cluster.offline} 个离线` : ""}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${icon("activity", 14)} 在途任务</div>
        <div class="kpi-value">${cluster.activeJobs}</div>
        <div class="kpi-sub">来自在线站点的 system_status</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${icon("disk", 14)} 可用磁盘</div>
        <div class="kpi-value">${esc(fmtBytes(cluster.diskFreeBytes))}</div>
        <div class="kpi-sub">在线站点工作区所在磁盘合计</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${icon("clock", 14)} 平均探测延迟</div>
        <div class="kpi-value">${esc(fmtMs(cluster.avgLatencyMs))}</div>
        <div class="kpi-sub">巡检间隔 ${Math.round(snapshot.settings.monitorIntervalMs / 1000)}s · 超时 ${snapshot.settings.statusTimeoutMs}ms</div>
      </div>
    </div>
  `;
  const cards = sites.map((site) => siteCardHtml(site)).join("");
  viewEl.innerHTML = `
    <div class="page-head">
      <div>
        <h1>集群总览</h1>
        <p>通过 admin token 统一巡检 ${sites.length} 个 LAN Operations MCP 服务 · 最近巡检 ${esc(fmtRelative(cluster.lastPollAt))} · ${cluster.polling ? "正在巡检…" : "空闲"}</p>
      </div>
      <div class="page-actions">
        <span class="badge primary">${icon("shield", 12)} Token 已加密存储</span>
      </div>
    </div>
    ${kpis}
    <div class="site-grid">${cards || `<div class="card card-pad empty-state">没有站点配置</div>`}</div>
    <p class="muted" style="margin: 16px 2px 0; font-size: 12px;">可用 MCP 工具：${availableTools.map((tool) => `<code>${esc(tool)}</code>`).join(" · ")}</p>
  `;
}

function siteCardHtml(site) {
  const rt = site.runtime;
  const st = statusOf(site);
  const serverLabel = rt.serverInfo ? `${rt.serverInfo.name} ${rt.serverInfo.version}`.trim() : "—";
  const activeJobs = rt.systemStatus?.active_jobs;
  const endpointDisplay = String(site.endpoint).replace(/^https?:\/\//, "");
  const notice = !site.hasToken
    ? `<div class="notice warn">${icon("alert", 14)} <span>尚未配置 admin token，无法巡检。<button class="btn btn-sm btn-secondary" type="button" data-action="open-config" data-site="${esc(site.id)}">配置 Token</button></span></div>`
    : !site.enabled
      ? `<div class="notice">${icon("shield", 14)} <span>站点已停用，不参与自动巡检与批量默认选择。</span></div>`
      : rt.error
        ? `<div class="notice error">${icon("alert", 14)} <span>${esc(rt.error)}</span></div>`
        : "";
  return `
    <article class="site-card" data-site-card="${esc(site.id)}">
      <div class="site-card-top">
        <div class="site-ident">
          <span class="status-dot ${st}" title="${esc(statusLabel(st))}"></span>
          <div style="min-width:0">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              <span class="site-name" title="${esc(site.name)}">${esc(site.name)}</span>
              <span class="site-id">#${esc(site.id)}</span>
            </div>
            <div class="site-endpoint" title="${esc(site.endpoint)}">${esc(endpointDisplay)}</div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex:none">
          ${statusPill(site)}
        </div>
      </div>
      <div class="metrics-grid">
        <div class="metric"><div class="metric-label">服务端</div><div class="metric-value" title="${esc(serverLabel)}">${esc(serverLabel)}</div></div>
        <div class="metric"><div class="metric-label">探测延迟</div><div class="metric-value">${esc(fmtMs(rt.latencyMs))}</div></div>
        <div class="metric"><div class="metric-label">系统负载 1/5/15m</div><div class="metric-value" title="${esc(fmtLoad(rt.systemStatus))}">${esc(fmtLoad(rt.systemStatus))}</div></div>
        <div class="metric"><div class="metric-label">可用磁盘</div><div class="metric-value">${esc(fmtBytes(rt.systemStatus?.disk_free_bytes))}</div></div>
        <div class="metric"><div class="metric-label">在途任务</div><div class="metric-value">${typeof activeJobs === "number" ? activeJobs : "—"}</div></div>
        <div class="metric"><div class="metric-label">工具 / Token</div><div class="metric-value">${rt.tools.length || "—"} 个 · ${site.hasToken ? "已配置" : "缺失"}</div></div>
      </div>
      <div class="site-spark">
        <div>
          <div class="spark-label">延迟趋势（最近 ${Math.min(60, rt.history.length)} 次）</div>
          <div class="spark-value">${rt.history.length ? `latest ${fmtMs(rt.latencyMs)}` : "等待首次巡检"}</div>
        </div>
        ${sparklineSvg(rt.history)}
      </div>
      <div class="workspace-line" title="${esc(rt.systemStatus?.workspace || site.workspace)}">${icon("folder", 13)} ${esc(rt.systemStatus?.workspace || site.workspace)}</div>
      ${notice}
      <div class="site-footer">
        <div class="site-footer-meta">最近巡检 ${esc(fmtRelative(rt.lastCheckAt))}${rt.lastOkAt ? ` · 最近成功 ${esc(fmtTime(rt.lastOkAt))}` : ""}</div>
        <div class="site-footer-actions">
          <button class="btn btn-sm btn-secondary" type="button" data-action="refresh-site" data-site="${esc(site.id)}" title="立即巡检该站点">${icon("refresh", 13)}</button>
          <button class="btn btn-sm btn-secondary" type="button" data-action="open-config" data-site="${esc(site.id)}">${icon("settings", 13)} 配置</button>
          <button class="btn btn-sm btn-primary" type="button" data-action="open-site" data-site="${esc(site.id)}">详情</button>
        </div>
      </div>
    </article>
  `;
}

function renderView() {
  if (state.view === "overview") renderOverview();
  else if (state.view === "tasks") renderTasksView();
  else if (state.view === "config") renderConfigView();
  else if (state.view === "batch") renderBatchView();
  else if (state.view === "audit") renderAuditView();
  updateHeader();
}

function switchView(view) {
  if (state.view === "tasks" && view !== "tasks") stopTaskPolling();
  state.view = view;
  renderView();
  if (view === "tasks") void loadTasks();
  if (view === "batch") loadBatchJobs();
  if (view === "audit") loadAudit();
}

/* ---------- Config view ---------- */

function renderConfigView() {
  const snapshot = state.snapshot;
  if (!snapshot) {
    viewEl.innerHTML = `<div class="card card-pad empty-state">正在加载配置…</div>`;
    return;
  }
  const cards = snapshot.sites
    .map((site) => configCardHtml(site))
    .join("");
  viewEl.innerHTML = `
    <div class="page-head">
      <div>
        <h1>集群配置</h1>
        <p>统一维护 ${snapshot.sites.length} 个 MCP 监控节点的 Endpoint、工作区、超时与 admin token，支持新增自定义节点。Token 仅以 AES-256-GCM 密文保存在服务端本地，任何接口都不回显。</p>
      </div>
      <div class="page-actions">
        <button class="btn btn-primary" type="button" data-action="open-add-node">${icon("server", 14)} 新增监控节点</button>
        <button class="btn btn-secondary" type="button" data-action="import-tokens">${icon("shield", 14)} 导入本机 Token</button>
        <button class="btn btn-secondary" type="button" data-action="import-tokens-overwrite" title="用环境变量或 ~/.config 下的文件覆盖已有 Token">覆盖导入</button>
      </div>
    </div>
    <form id="config-form">
      <div class="section-stack">
        <section class="card card-pad">
          <div class="card-head">
            <div>
              <h2 class="card-title">巡检设置</h2>
              <p class="card-sub">自动巡检周期与单次状态探测超时；保存后立即生效。</p>
            </div>
          </div>
          <div class="form-grid">
            <div class="form-field">
              <label for="cfg-monitor-interval">巡检间隔（秒）</label>
              <input class="input" id="cfg-monitor-interval" type="number" min="5" max="3600" step="1" value="${Math.round(snapshot.settings.monitorIntervalMs / 1000)}" />
              <span class="hint">默认 30 秒，范围 5 ~ 3600 秒</span>
            </div>
            <div class="form-field">
              <label for="cfg-status-timeout">状态探测超时（毫秒）</label>
              <input class="input" id="cfg-status-timeout" type="number" min="1000" max="60000" step="500" value="${snapshot.settings.statusTimeoutMs}" />
              <span class="hint">单个 MCP HTTP 请求超时，默认 8000 ms</span>
            </div>
          </div>
        </section>
        <div class="notice info">${icon("shield", 15)} <span>5 个预设节点固定为 <code>19 / 147 / 31 / 37 / 66</code>（可停用）；可新增自定义监控节点并随时删除。Token 留空表示保持不变；勾选“清除 Token”则在保存后移除。</span></div>
        <div class="config-grid">${cards}</div>
        <div class="form-actions" style="margin-top:0">
          <button class="btn btn-primary" type="submit">${icon("check", 15)} 保存全部配置</button>
        </div>
      </div>
    </form>
  `;
}

function tokenStateText(site) {
  if (!site.hasToken) return "未配置 admin token";
  const parts = ["已配置"];
  if (site.tokenSource) parts.push(`来源 ${site.tokenSource}`);
  if (site.tokenUpdatedAt) parts.push(`更新于 ${fmtDateTime(site.tokenUpdatedAt)}`);
  return parts.join(" · ");
}

function configCardHtml(site) {
  const st = statusOf(site);
  return `
    <section class="config-card" data-config-site="${esc(site.id)}">
      <div class="config-card-head">
        <div>
          <div class="config-card-title">
            <span class="status-dot ${st}"></span>
            <span>${esc(site.name)}</span>
            <span class="site-id">#${esc(site.id)}</span>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:6px">
          <span class="badge ${site.builtin ? "muted" : "primary"}">${site.builtin ? "预设" : "自定义"}</span>
          <span class="badge ${site.hasToken ? "success" : "warn"}">${site.hasToken ? "Token 已配置" : "Token 缺失"}</span>
          ${statusPill(site)}
        </div>
      </div>
      <div class="form-grid">
        <div class="form-field">
          <label>站点名称</label>
          <input class="input" data-field="name" type="text" maxlength="64" value="${esc(site.name)}" />
        </div>
        <div class="form-field">
          <label>显示状态</label>
          <div class="inline-fields" style="min-height:35px">
            <label class="checkbox-row"><input data-field="enabled" type="checkbox" ${site.enabled ? "checked" : ""} /> 启用自动巡检</label>
            <label class="checkbox-row"><input data-field="tlsVerify" type="checkbox" ${site.tlsVerify ? "checked" : ""} /> 校验 TLS</label>
          </div>
          <span class="hint">内网自签证书保持关闭；有可信 CA 时再开启</span>
        </div>
        <div class="form-field full">
          <label>MCP Endpoint</label>
          <input class="input mono" data-field="endpoint" type="url" value="${esc(site.endpoint)}" spellcheck="false" />
        </div>
        <div class="form-field">
          <label>工作区根目录（绝对路径）</label>
          <input class="input mono" data-field="workspace" type="text" value="${esc(site.workspace)}" spellcheck="false" />
        </div>
        <div class="form-field">
          <label>调用超时（毫秒）</label>
          <input class="input" data-field="timeoutMs" type="number" min="1000" max="600000" step="1000" value="${site.timeoutMs}" />
        </div>
        <div class="form-field full">
          <label>admin token</label>
          <input class="input mono" data-field="token" type="password" autocomplete="new-password" placeholder="${site.hasToken ? "已配置（留空保持不变）" : "请输入 admin token"}" />
          <span class="hint">${esc(tokenStateText(site))}</span>
          ${site.hasToken ? `<label class="checkbox-row"><input data-field="clearToken" type="checkbox" /> 清除已保存的 Token</label>` : ""}
        </div>
      </div>
      <div class="config-result" id="cfg-test-${esc(site.id)}"></div>
      <div class="form-actions" style="margin-top:12px">
        ${site.builtin ? "" : `<button class="btn btn-sm btn-danger-soft" type="button" data-action="delete-config-site" data-site="${esc(site.id)}" style="margin-right:auto">${icon("alert", 13)} 删除节点</button>`}
        <button class="btn btn-sm btn-secondary" type="button" data-action="test-config-site" data-site="${esc(site.id)}">测试连接</button>
      </div>
    </section>
  `;
}

function readConfigCard(siteId) {
  const card = viewEl.querySelector(`.config-card[data-config-site="${siteId}"]`);
  if (!card) return null;
  const field = (name) => card.querySelector(`[data-field="${name}"]`);
  const tokenValue = field("token")?.value.trim() || "";
  const clearToken = field("clearToken")?.checked === true;
  const patch = {
    id: siteId,
    name: field("name").value.trim(),
    endpoint: field("endpoint").value.trim(),
    workspace: field("workspace").value.trim(),
    timeoutMs: Number(field("timeoutMs").value),
    tlsVerify: field("tlsVerify").checked,
    enabled: field("enabled").checked,
  };
  if (clearToken) patch.clearToken = true;
  else if (tokenValue) patch.token = tokenValue;
  return patch;
}

function validateSitePatch(patch) {
  if (!patch.name) return "站点名称不能为空";
  if (!/^https?:\/\//i.test(patch.endpoint)) return "MCP Endpoint 必须以 http:// 或 https:// 开头";
  try {
    new URL(patch.endpoint);
  } catch {
    return "MCP Endpoint 不是合法 URL";
  }
  if (!patch.workspace.startsWith("/")) return "工作区必须是绝对路径";
  if (!Number.isFinite(patch.timeoutMs) || patch.timeoutMs < 1000 || patch.timeoutMs > 600000) {
    return "调用超时必须在 1000 ~ 600000 ms 之间";
  }
  return null;
}

async function saveConfigForm() {
  const snapshot = state.snapshot;
  if (!snapshot) return;
  const intervalSec = Number($("#cfg-monitor-interval")?.value);
  const statusTimeoutMs = Number($("#cfg-status-timeout")?.value);
  if (!Number.isFinite(intervalSec) || intervalSec < 5 || intervalSec > 3600) {
    showToast("巡检间隔需在 5 ~ 3600 秒之间", "error");
    return;
  }
  if (!Number.isFinite(statusTimeoutMs) || statusTimeoutMs < 1000 || statusTimeoutMs > 60000) {
    showToast("状态探测超时需在 1000 ~ 60000 ms 之间", "error");
    return;
  }
  const sites = [];
  let clearCount = 0;
  for (const site of snapshot.sites) {
    const patch = readConfigCard(site.id);
    if (!patch) continue;
    const problem = validateSitePatch(patch);
    if (problem) {
      showToast(`${site.name}：${problem}`, "error");
      return;
    }
    if (patch.clearToken) clearCount += 1;
    sites.push(patch);
  }
  if (clearCount > 0) {
    const ok = await showConfirm({
      title: "确认清除 Token",
      message: `本次保存将清除 ${clearCount} 个站点的 admin token，这些站点在重新配置前无法巡检。`,
      confirmText: "确认清除并保存",
      danger: true,
    });
    if (!ok) return;
  }
  try {
    const next = await api("/api/config", {
      method: "PUT",
      body: {
        settings: {
          monitorIntervalMs: Math.round(intervalSec * 1000),
          statusTimeoutMs: Math.round(statusTimeoutMs),
        },
        sites,
      },
    });
    applySnapshot(next, { render: false });
    renderConfigView();
    showToast("集群配置已保存", "success");
  } catch (error) {
    showToast(`保存失败：${error.message}`, "error");
  }
}

async function testConfigSite(siteId, button) {
  const card = viewEl.querySelector(`.config-card[data-config-site="${siteId}"]`);
  const resultEl = $(`#cfg-test-${siteId}`);
  if (!card || !resultEl) return;
  const field = (name) => card.querySelector(`[data-field="${name}"]`);
  const tokenValue = field("token")?.value.trim() || "";
  const clearToken = field("clearToken")?.checked === true;
  const body = {
    endpoint: field("endpoint").value.trim(),
    tlsVerify: field("tlsVerify").checked,
    timeoutMs: Number(field("timeoutMs").value),
  };
  if (clearToken) body.clearToken = true;
  else if (tokenValue) body.token = tokenValue;
  const original = button.textContent;
  button.disabled = true;
  button.textContent = "测试中…";
  resultEl.innerHTML = `<div class="notice info">正在连接 MCP 服务…</div>`;
  try {
    const data = await api(`/api/sites/${encodeURIComponent(siteId)}/test`, { method: "POST", body });
    const info = data.serverInfo ? `${data.serverInfo.name} ${data.serverInfo.version}`.trim() : "MCP";
    resultEl.innerHTML = `<div class="notice success">连接成功：${esc(info)} · ${esc(String(data.toolCount))} 个工具 · ${esc(fmtMs(data.latencyMs))}</div>`;
  } catch (error) {
    resultEl.innerHTML = `<div class="notice error">连接失败：${esc(error.message)}</div>`;
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}

async function importLocalTokens(overwrite) {
  if (overwrite) {
    const ok = await showConfirm({
      title: "覆盖导入本机 Token",
      message: "将读取本机环境变量与 ~/.config 下的 ikc-lan-agent-token* 文件，并覆盖项目中已保存的 5 个站点 Token。",
      confirmText: "覆盖导入",
      danger: true,
    });
    if (!ok) return;
  }
  try {
    const data = await api("/api/sites/import-local", { method: "POST", body: { overwrite: Boolean(overwrite) } });
    applySnapshot(data.snapshot, { render: false });
    renderConfigView();
    const imported = data.results.filter((item) => item.imported).map((item) => item.id);
    if (imported.length > 0) showToast(`已导入 Token：${imported.join("、")}`, "success");
    else showToast("没有新的 Token 可导入（可能均已配置或本机未找到凭证）");
  } catch (error) {
    showToast(`导入失败：${error.message}`, "error");
  }
}

/* ---------- Add / delete custom nodes ---------- */

function showAddNodeModal() {
  return new Promise((resolve) => {
    clearTaskDetailTimer();
    state.taskModal = null;
    modalCard.classList.remove("is-wide");
    modalLayer.dataset.kind = "add-node";
    modalTitle.textContent = "新增监控节点";
    modalBody.innerHTML = `
      <p style="margin:0 0 12px">新增节点会立即参与巡检、任务中心、批量运维与文件/命令管理；admin token 仅加密保存在服务端。</p>
      <form id="add-node-form" class="form-grid" autocomplete="off">
        <div class="form-field">
          <label for="add-node-id">节点 ID（可选）</label>
          <input class="input mono" id="add-node-id" name="id" type="text" placeholder="留空自动生成，如 node-a1b2c3" maxlength="32" spellcheck="false" />
          <span class="hint">字母/数字/下划线/连字符，最长 32 字符</span>
        </div>
        <div class="form-field">
          <label for="add-node-name">节点名称</label>
          <input class="input" id="add-node-name" name="name" type="text" placeholder="如 站点 88 / 测试节点" maxlength="64" />
        </div>
        <div class="form-field full">
          <label for="add-node-endpoint">MCP Endpoint</label>
          <input class="input mono" id="add-node-endpoint" name="endpoint" type="url" placeholder="https://10.x.x.x:8080/mcp" spellcheck="false" />
        </div>
        <div class="form-field">
          <label for="add-node-workspace">工作区根目录（绝对路径）</label>
          <input class="input mono" id="add-node-workspace" name="workspace" type="text" placeholder="/ikc/lan-workspace" spellcheck="false" />
        </div>
        <div class="form-field">
          <label for="add-node-timeout">调用超时（毫秒）</label>
          <input class="input" id="add-node-timeout" name="timeoutMs" type="number" min="1000" max="600000" step="1000" value="120000" />
        </div>
        <div class="form-field full">
          <label for="add-node-token">admin token（必填）</label>
          <input class="input mono" id="add-node-token" name="token" type="password" autocomplete="new-password" placeholder="输入该节点 MCP 的 admin token" />
        </div>
        <div class="form-field full">
          <div class="inline-fields">
            <label class="checkbox-row"><input name="enabled" type="checkbox" checked /> 启用自动巡检</label>
            <label class="checkbox-row"><input name="tlsVerify" type="checkbox" /> 校验 TLS</label>
            <span class="hint">内网自签证书保持关闭</span>
          </div>
        </div>
      </form>
    `;
    modalActions.innerHTML = `
      <button class="btn btn-secondary" type="button" data-modal="cancel">取消</button>
      <button class="btn btn-primary" type="button" data-modal="ok">新增节点</button>
    `;
    modalLayer.hidden = false;
    document.body.classList.add("modal-open");
    modalResolver = resolve;
    setTimeout(() => $("#add-node-name")?.focus(), 30);
  });
}

function readAddNodeForm() {
  const form = $("#add-node-form");
  if (!form) return null;
  const value = (name) => form.elements.namedItem(name);
  const id = value("id")?.value.trim() || "";
  const name = value("name")?.value.trim() || "";
  const endpoint = value("endpoint")?.value.trim() || "";
  const workspace = value("workspace")?.value.trim() || "";
  const timeoutMs = Number(value("timeoutMs")?.value);
  const token = value("token")?.value.trim() || "";
  if (id && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(id)) {
    showToast("节点 ID 只能包含字母、数字、下划线和连字符，且以字母或数字开头", "error");
    return null;
  }
  if (!name) {
    showToast("请填写节点名称", "error");
    return null;
  }
  if (!/^https?:\/\//i.test(endpoint)) {
    showToast("MCP Endpoint 必须以 http:// 或 https:// 开头", "error");
    return null;
  }
  try {
    new URL(endpoint);
  } catch {
    showToast("MCP Endpoint 不是合法 URL", "error");
    return null;
  }
  if (!workspace.startsWith("/")) {
    showToast("工作区必须是绝对路径", "error");
    return null;
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1000 || timeoutMs > 600000) {
    showToast("调用超时必须在 1000 ~ 600000 ms 之间", "error");
    return null;
  }
  if (!token) {
    showToast("请填写 admin token", "error");
    return null;
  }
  return {
    id: id || undefined,
    name,
    endpoint,
    workspace,
    timeoutMs,
    tlsVerify: value("tlsVerify")?.checked === true,
    enabled: value("enabled")?.checked === true,
    token,
  };
}

async function openAddNodeDialog() {
  const payload = await showAddNodeModal();
  if (!payload) return;
  try {
    const data = await api("/api/sites", { method: "POST", body: payload });
    applySnapshot(data.snapshot, { render: false });
    renderConfigView();
    const site = data.site;
    const rt = data.snapshot.sites.find((item) => item.id === site.id)?.runtime;
    showToast(
      rt?.online
        ? `已新增节点 ${site.name}（#${site.id}），巡检在线`
        : `已新增节点 ${site.name}（#${site.id}）`,
      "success"
    );
  } catch (error) {
    showToast(`新增节点失败：${error.message}`, "error");
  }
}

async function deleteCustomSite(siteId) {
  const site = siteById(siteId);
  if (!site) return;
  const ok = await showConfirm({
    title: "删除监控节点",
    message: `将从监管台移除自定义节点 ${site.name}（#${siteId}）并停止巡检；不会影响远端 MCP 服务。`,
    confirmText: "确认删除",
    danger: true,
  });
  if (!ok) return;
  try {
    const snapshot = await api(`/api/sites/${encodeURIComponent(siteId)}`, { method: "DELETE" });
    applySnapshot(snapshot, { render: false });
    renderConfigView();
    showToast(`已删除节点 ${site.name}（#${siteId}）`, "success");
  } catch (error) {
    showToast(`删除节点失败：${error.message}`, "error");
  }
}

/* ---------- Batch view ---------- */

function renderBatchView() {
  const snapshot = state.snapshot;
  if (!snapshot) {
    viewEl.innerHTML = `<div class="card card-pad empty-state">正在加载站点…</div>`;
    return;
  }
  const siteOptions = snapshot.sites
    .map((site) => {
      const checked = site.enabled && site.hasToken;
      const disabled = !site.hasToken;
      const bits = [];
      if (!site.hasToken) bits.push("未配置 Token");
      if (!site.enabled) bits.push("已停用");
      return `
        <label class="batch-site-option ${disabled ? "is-disabled" : ""}">
          <input type="checkbox" data-batch-site="${esc(site.id)}" ${checked ? "checked" : ""} ${disabled ? "disabled" : ""} />
          <span class="status-dot ${statusOf(site)}"></span>
          <span style="flex:1;min-width:0">${esc(site.name)} <span class="muted">#${esc(site.id)}</span></span>
          ${bits.length ? `<span class="badge ${disabled ? "warn" : "muted"}">${esc(bits.join(" · "))}</span>` : ""}
        </label>
      `;
    })
    .join("");
  viewEl.innerHTML = `
    <div class="page-head">
      <div>
        <h1>批量运维</h1>
        <p>一次向多个站点下发同一命令并汇总结果；命令经 <code>bash -lc</code> 以站点用户身份执行，写操作前请确认影响范围。</p>
      </div>
      <div class="page-actions">
        <button class="btn btn-secondary" type="button" data-action="batch-refresh-jobs">${icon("refresh", 14)} 刷新任务列表</button>
      </div>
    </div>
    <div class="batch-layout">
      <form class="card card-pad" id="batch-form">
        <div class="card-head">
          <div>
            <h2 class="card-title">命令下发</h2>
            <p class="card-sub">默认只读诊断预设；自定义命令在提交前会再次确认。</p>
          </div>
        </div>
        <div class="preset-row">
          ${BATCH_PRESETS.map((preset) => `<button class="preset-chip" type="button" data-action="batch-preset" data-command="${esc(preset.command)}">${esc(preset.label)}</button>`).join("")}
        </div>
        <div class="form-grid">
          <div class="form-field full">
            <label for="batch-command">命令（bash -lc）</label>
            <textarea class="textarea mono" id="batch-command" placeholder="hostname; uptime">hostname; id -un; uptime</textarea>
            <span class="hint">命令在远端工作区执行，拥有该站点用户的完整权限。</span>
          </div>
          <div class="form-field">
            <label for="batch-cwd">工作目录（可选）</label>
            <input class="input mono" id="batch-cwd" type="text" placeholder="留空：各站点工作区根目录" spellcheck="false" />
          </div>
          <div class="form-field">
            <label for="batch-timeout">单站超时（秒）</label>
            <input class="input" id="batch-timeout" type="number" min="5" max="600" step="5" value="60" />
          </div>
          <div class="form-field full">
            <div class="field-label">目标站点</div>
            <div class="batch-sites">${siteOptions}</div>
          </div>
        </div>
        <div class="form-actions">
          <button class="btn btn-primary" type="submit">${icon("play", 14)} 执行批量命令</button>
        </div>
      </form>
      <section class="card card-pad" id="batch-results">
        ${batchResultsHtml()}
      </section>
    </div>
  `;
}

function upsertBatchJob(job) {
  const index = state.batchJobs.findIndex((item) => item.id === job.id);
  if (index >= 0) state.batchJobs[index] = job;
  else state.batchJobs.unshift(job);
  state.batchJobs.sort((a, b) => b.createdAt - a.createdAt);
}

function batchStatusBadge(status) {
  if (status === "succeeded") return '<span class="pill online">全部成功</span>';
  if (status === "failed") return '<span class="pill offline">失败</span>';
  if (status === "partial") return '<span class="pill pending">部分成功</span>';
  return '<span class="pill pending">执行中</span>';
}

function siteJobStatusBadge(status) {
  if (status === "succeeded") return '<span class="pill online">成功</span>';
  if (status === "failed") return '<span class="pill offline">失败</span>';
  if (status === "running") return '<span class="pill pending">执行中</span>';
  return '<span class="pill muted">排队中</span>';
}

function batchResultsHtml() {
  if (!state.snapshot) return "";
  const active = state.batchJobs.find((job) => job.id === state.batchActiveId) || null;
  const pills = state.batchJobs.length
    ? `<div class="batch-job-list">${state.batchJobs
        .slice(0, 12)
        .map(
          (job) =>
            `<button type="button" class="batch-job-pill ${job.id === state.batchActiveId ? "is-active" : ""}" data-action="batch-select" data-job-id="${esc(job.id)}" title="${esc(fmtDateTime(job.createdAt))}">${esc(job.id)} · ${esc(job.status)}</button>`
        )
        .join("")}</div>`
    : "";
  if (!active) {
    return `<div class="card-head"><div><h2 class="card-title">任务结果</h2><p class="card-sub">尚未执行批量命令</p></div></div>${pills}<div class="empty-state"><strong>暂无批量任务</strong>在上方选择预设或填写命令，提交后可在此查看每个站点的输出。</div>`;
  }
  const duration = active.finishedAt ? active.finishedAt - active.createdAt : Date.now() - active.createdAt;
  const siteBlocks = active.sites
    .map((siteResult) => {
      const site = siteById(siteResult.siteId);
      const name = site ? `${site.name} (#${site.id})` : siteResult.siteId;
      const output = siteResult.output || "";
      const detailsOpen = siteResult.status !== "queued" && siteResult.status !== "running";
      return `
        <div class="batch-site-result">
          <div class="batch-site-result-head">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <strong>${esc(name)}</strong>
              ${siteJobStatusBadge(siteResult.status)}
            </div>
            <div class="muted" style="font-size:12px">
              ${siteResult.exitCode !== null && siteResult.exitCode !== undefined ? `exit=${esc(String(siteResult.exitCode))} · ` : ""}
              ${siteResult.durationMs !== null ? `耗时 ${esc(fmtDuration(siteResult.durationMs))}` : ""}
              ${siteResult.jobId ? ` · job ${esc(siteResult.jobId)}` : ""}
            </div>
          </div>
          <div class="batch-site-result-body">
            ${siteResult.error ? `<div class="notice error">${icon("alert", 14)} <span>${esc(siteResult.error)}</span></div>` : ""}
            ${
              siteResult.status === "queued" || siteResult.status === "running"
                ? `<div class="muted" style="font-size:12.5px">${siteResult.status === "queued" ? "等待执行…" : "正在远端执行…"}</div>`
                : `<details ${detailsOpen ? "open" : ""}><summary class="muted" style="font-size:12px;cursor:pointer">命令输出${siteResult.truncated ? "（已截断）" : ""}</summary><pre>${esc(output || "（无输出）")}</pre></details>`
            }
          </div>
        </div>
      `;
    })
    .join("");
  return `
    <div class="card-head">
      <div>
        <h2 class="card-title">任务结果 ${batchStatusBadge(active.status)}</h2>
        <p class="card-sub">${esc(active.id)} · ${esc(fmtDateTime(active.createdAt))} · 耗时 ${esc(fmtDuration(duration))} · 超时 ${esc(String(active.timeoutSec))}s</p>
      </div>
      <button class="btn btn-sm btn-secondary" type="button" data-action="batch-refresh-jobs">${icon("refresh", 13)} 刷新</button>
    </div>
    ${pills}
    <pre class="code-block light" style="max-height:120px;margin-bottom:10px">${esc(active.command)}</pre>
    ${siteBlocks}
  `;
}

function updateBatchResults() {
  const container = $("#batch-results");
  if (container && state.view === "batch") container.innerHTML = batchResultsHtml();
}

async function loadBatchJobs() {
  try {
    const data = await api("/api/batch");
    state.batchJobs = Array.isArray(data.jobs) ? data.jobs : [];
    if (!state.batchActiveId && state.batchJobs.length > 0) {
      state.batchActiveId = state.batchJobs[0].id;
    }
    if (state.batchActiveId) {
      const active = state.batchJobs.find((job) => job.id === state.batchActiveId);
      if (active?.status === "running") ensureBatchPolling(active.id);
    }
    updateBatchResults();
  } catch (error) {
    if (state.view === "batch") showToast(`加载批量任务失败：${error.message}`, "error");
  }
}

function ensureBatchPolling(jobId) {
  if (state.batchPollTarget === jobId) return;
  state.batchPollTarget = jobId;
  if (state.batchPollTimer) clearTimeout(state.batchPollTimer);
  const tick = async () => {
    if (state.batchPollTarget !== jobId) return;
    try {
      const data = await api(`/api/batch/${encodeURIComponent(jobId)}`);
      if (state.batchPollTarget !== jobId) return;
      upsertBatchJob(data.job);
      updateBatchResults();
      if (data.job.status === "running") {
        state.batchPollTimer = setTimeout(tick, 1000);
        return;
      }
    } catch (error) {
      console.warn("batch poll failed", error);
    }
    if (state.batchPollTarget === jobId) {
      state.batchPollTarget = null;
      state.batchPollTimer = null;
    }
  };
  void tick();
}

async function runBatchForm() {
  const commandEl = $("#batch-command");
  const command = commandEl?.value.trim() || "";
  if (!command) {
    showToast("请输入要执行的命令", "error");
    return;
  }
  const ids = [...viewEl.querySelectorAll("[data-batch-site]:checked")].map((el) => el.dataset.batchSite);
  if (ids.length === 0) {
    showToast("请至少选择一个已配置 Token 的站点", "error");
    return;
  }
  const cwd = $("#batch-cwd")?.value.trim() || "";
  const timeoutSec = Number($("#batch-timeout")?.value);
  if (!Number.isFinite(timeoutSec) || timeoutSec < 5 || timeoutSec > 600) {
    showToast("单站超时需在 5 ~ 600 秒之间", "error");
    return;
  }
  const siteNames = ids.map((id) => siteById(id)?.name || id).join("、");
  const ok = await showConfirm({
    title: "确认批量执行命令",
    message: `将在 ${ids.length} 个站点（${siteNames}）执行以下命令。命令以站点用户身份运行，请确认影响范围。`,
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
    state.batchActiveId = data.job.id;
    updateBatchResults();
    ensureBatchPolling(data.job.id);
    showToast("批量任务已开始", "success");
  } catch (error) {
    showToast(`批量任务创建失败：${error.message}`, "error");
  }
}

/* ---------- Tasks (in-flight + history) ---------- */

function stopTaskPolling() {
  if (state.taskPollTimer) {
    clearTimeout(state.taskPollTimer);
    state.taskPollTimer = null;
  }
}

function scheduleTaskPolling() {
  stopTaskPolling();
  if (!state.adminToken || state.view !== "tasks" || !state.tasks.auto) return;
  state.taskPollTimer = setTimeout(() => {
    state.taskPollTimer = null;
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

function renderTasksView() {
  const sites = state.snapshot?.sites || [];
  if (state.tasks.siteId !== "all" && !sites.some((site) => site.id === state.tasks.siteId)) {
    state.tasks.siteId = "all";
  }
  const siteOptions = [
    `<option value="all" ${state.tasks.siteId === "all" ? "selected" : ""}>全部站点</option>`,
    ...sites.map(
      (site) =>
        `<option value="${esc(site.id)}" ${state.tasks.siteId === site.id ? "selected" : ""}>${esc(site.name)} (#${esc(site.id)})${site.enabled ? "" : " · 已停用"}</option>`
    ),
  ].join("");
  viewEl.innerHTML = `
    <div class="page-head">
      <div>
        <h1>任务中心</h1>
        <p>聚合查看所有启用站点的在途与历史任务；点击任务 ID 或“详情”查看完整输出与元数据。</p>
      </div>
      <div class="page-actions">
        <label class="checkbox-row" title="每 5 秒自动刷新任务列表"><input type="checkbox" id="task-auto" ${state.tasks.auto ? "checked" : ""} /> 自动刷新</label>
        <button class="btn btn-secondary" type="button" data-action="task-refresh">${icon("refresh", 14)} 刷新任务</button>
      </div>
    </div>
    <div id="task-kpis"></div>
    <div id="task-errors"></div>
    <section class="card card-pad">
      <div class="task-toolbar" style="margin-bottom:12px">
        <div class="task-filter-group">
          <button type="button" class="task-filter-btn" data-action="task-filter" data-filter="all">全部</button>
          <button type="button" class="task-filter-btn" data-action="task-filter" data-filter="active">在途</button>
          <button type="button" class="task-filter-btn" data-action="task-filter" data-filter="history">历史</button>
        </div>
        <select class="select" id="task-site-filter" style="width:auto;min-width:180px">${siteOptions}</select>
        <input class="input task-search" id="task-search" type="search" placeholder="搜索任务 ID / 状态 / 站点 / actor" value="${esc(state.tasks.search)}" />
      </div>
      <div id="task-list"></div>
    </section>
  `;
  updateTasksDom();
}

function tasksKpisHtml() {
  const tasks = state.tasks;
  const okSites = tasks.sites.filter((site) => site.ok).length;
  const totalSites = tasks.sites.length;
  return `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">${icon("activity", 14)} 在途任务</div>
        <div class="kpi-value">${tasks.totalActive}</div>
        <div class="kpi-sub">排队中 / 执行中的远端任务</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${icon("list", 14)} 历史任务</div>
        <div class="kpi-value">${tasks.totalHistory}</div>
        <div class="kpi-sub">成功 / 失败 / 取消 / 超时</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${icon("server", 14)} 活跃站点</div>
        <div class="kpi-value">${okSites}<small>/ ${totalSites}</small></div>
        <div class="kpi-sub">停用或未配置 Token 的站点不参与</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${icon("refresh", 14)} 最近刷新</div>
        <div class="kpi-value" style="font-size:20px">${esc(tasks.fetchedAt ? fmtRelative(tasks.fetchedAt) : "尚未刷新")}</div>
        <div class="kpi-sub">${tasks.loading ? "正在刷新…" : tasks.auto ? "每 5 秒自动刷新已开启" : "自动刷新已关闭"}</div>
      </div>
    </div>
  `;
}

function tasksErrorsHtml() {
  const parts = [];
  if (state.tasks.error) {
    parts.push(`<div class="notice error" style="margin-bottom:10px">${icon("alert", 14)} <span>任务聚合失败：${esc(state.tasks.error)}</span></div>`);
  }
  const failed = state.tasks.sites.filter((site) => !site.ok);
  if (failed.length > 0) {
    parts.push(
      `<div class="notice warn" style="margin-bottom:12px">${icon("alert", 14)} <span><strong>部分站点任务获取失败：</strong>${failed
        .map((site) => `${esc(site.siteName)} (#${esc(site.siteId)})：${esc(site.error || "未知错误")}`)
        .join("；")}</span></div>`
    );
  }
  return parts.join("");
}

function taskMatchesFilter(job, filter) {
  const active = isActiveJobStatus(job.status);
  if (filter === "active") return active;
  if (filter === "history") return !active;
  return true;
}

function filteredTaskJobs() {
  const search = state.tasks.search.trim().toLowerCase();
  return state.tasks.jobs
    .filter((job) => {
      if (state.tasks.siteId !== "all" && String(job.siteId) !== state.tasks.siteId) return false;
      if (!taskMatchesFilter(job, state.tasks.filter)) return false;
      if (!search) return true;
      const haystack = [
        job.id,
        job.status,
        jobStatusLabel(job.status),
        job.siteId,
        job.siteName,
        job.actor,
        job.exit_code,
        job.error,
      ]
        .map((value) => String(value ?? ""))
        .join(" ")
        .toLowerCase();
      return haystack.includes(search);
    })
    .sort((a, b) => jobCreatedMs(b.created) - jobCreatedMs(a.created));
}

function renderTaskListHtml() {
  const tasks = state.tasks;
  if (!tasks.fetchedAt && tasks.loading) {
    return `<div class="empty-state"><strong>正在加载任务列表…</strong>聚合所有启用站点的 list_jobs</div>`;
  }
  if (!tasks.fetchedAt && tasks.error) {
    return `<div class="empty-state"><strong>任务列表加载失败</strong>${esc(tasks.error)}</div>`;
  }
  const filtered = filteredTaskJobs();
  const display = filtered.slice(0, 300);
  if (display.length === 0) {
    const hint =
      tasks.jobs.length === 0
        ? "启用的站点当前没有任务记录"
        : "没有符合当前筛选条件的任务，试试切换“全部 / 在途 / 历史”或清空搜索";
    return `<div class="empty-state"><strong>暂无任务</strong>${esc(hint)}</div>`;
  }
  const rows = display
    .map((job) => {
      const site = siteById(job.siteId);
      const siteName = job.siteName || site?.name || job.siteId;
      const active = isActiveJobStatus(job.status);
      const extra = active
        ? `<span class="muted" style="font-size:12px">${esc(jobAgeText(job.created))}</span>`
        : `<span class="badge muted">exit=${esc(job.exit_code === null || job.exit_code === undefined ? "—" : String(job.exit_code))}</span>${
            job.truncated === true || job.truncated === 1 ? ' <span class="badge warn">截断</span>' : ""
          }`;
      const errorText =
        job.error && String(job.error).length > 0
          ? `<div class="muted" style="font-size:11.5px;max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(job.error)}">${esc(job.error)}</div>`
          : "";
      return `
        <tr>
          <td>
            <div style="font-weight:500">${esc(siteName)}</div>
            <div class="muted mono" style="font-size:11px">#${esc(job.siteId)}</div>
          </td>
          <td>
            <button class="link-btn mono" type="button" data-action="task-open" data-site="${esc(job.siteId)}" data-job="${esc(job.id)}" title="查看任务详情">${esc(job.id)}</button>
            ${errorText}
          </td>
          <td>${jobStatusPill(job.status)}</td>
          <td style="white-space:nowrap">${esc(fmtCreated(job.created))}</td>
          <td style="white-space:nowrap">${extra}</td>
          <td>
            <div class="row-actions">
              <button class="btn btn-sm btn-secondary" type="button" data-action="task-open" data-site="${esc(job.siteId)}" data-job="${esc(job.id)}">详情</button>
              ${active ? `<button class="btn btn-sm btn-danger-soft" type="button" data-action="task-cancel" data-site="${esc(job.siteId)}" data-job="${esc(job.id)}">取消</button>` : ""}
            </div>
          </td>
        </tr>
      `;
    })
    .join("");
  return `
    <div class="card-sub" style="margin-bottom:8px">
      显示 ${display.length} / 匹配 ${filtered.length}，共 ${tasks.jobs.length} 条任务（在途 ${tasks.totalActive} · 历史 ${tasks.totalHistory}）${filtered.length > 300 ? " · 仅显示最新 300 条" : ""}
    </div>
    <div class="task-table-wrap">
      <table class="data-table">
        <thead><tr><th>站点</th><th>任务 ID</th><th>状态</th><th>创建时间</th><th>运行 / 退出</th><th>操作</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

function updateTasksDom() {
  if (state.view !== "tasks") return;
  const kpis = $("#task-kpis");
  if (kpis) kpis.innerHTML = tasksKpisHtml();
  const errors = $("#task-errors");
  if (errors) errors.innerHTML = tasksErrorsHtml();
  const list = $("#task-list");
  if (list) list.innerHTML = renderTaskListHtml();
  document.querySelectorAll('[data-action="task-filter"]').forEach((button) => {
    button.classList.toggle("is-active", button.dataset.filter === state.tasks.filter);
  });
}

function openTaskDetail(siteId, jobId) {
  clearTaskDetailTimer();
  const site = siteById(siteId);
  state.taskModal = {
    siteId,
    jobId,
    siteName: site?.name || siteId,
    loading: true,
    data: null,
    error: null,
  };
  modalCard.classList.add("is-wide");
  modalLayer.dataset.kind = "task-detail";
  modalTitle.textContent = "任务详情";
  modalResolver = null;
  modalLayer.hidden = false;
  document.body.classList.add("modal-open");
  renderTaskModal();
  void loadTaskDetail(siteId, jobId);
}

function renderTaskModal() {
  const modal = state.taskModal;
  if (!modal) return;
  const ref =
    modal.data ||
    state.tasks.jobs.find(
      (job) => String(job.id) === String(modal.jobId) && String(job.siteId) === String(modal.siteId)
    ) ||
    {};
  const site = siteById(modal.siteId);
  const active = isActiveJobStatus(ref.status);
  const kv = `
    <div class="kv-grid task-detail-meta">
      <div class="kv-item"><div class="kv-label">站点</div><div class="kv-value">${esc(site?.name || modal.siteName)} <span class="site-id">#${esc(modal.siteId)}</span></div></div>
      <div class="kv-item"><div class="kv-label">状态</div><div class="kv-value">${jobStatusPill(ref.status)}${active ? ` <span class="muted" style="font-size:11.5px">${esc(jobAgeText(ref.created))}</span>` : ""}</div></div>
      <div class="kv-item"><div class="kv-label">任务 ID</div><div class="kv-value mono">${esc(modal.jobId)}</div></div>
      <div class="kv-item"><div class="kv-label">创建时间</div><div class="kv-value">${esc(fmtCreated(ref.created))}</div></div>
      <div class="kv-item"><div class="kv-label">退出码</div><div class="kv-value">${ref.exit_code === null || ref.exit_code === undefined ? "—" : esc(String(ref.exit_code))}</div></div>
      <div class="kv-item"><div class="kv-label">输出截断</div><div class="kv-value">${ref.truncated === true || ref.truncated === 1 ? "是" : "否"}</div></div>
      <div class="kv-item"><div class="kv-label">actor</div><div class="kv-value mono">${esc(ref.actor || "—")}</div></div>
      <div class="kv-item"><div class="kv-label">peer_ip</div><div class="kv-value mono">${esc(ref.peer_ip || "—")}</div></div>
    </div>
  `;
  let body = "";
  if (modal.error) {
    body += `<div class="notice error" style="margin-bottom:10px">${icon("alert", 14)} <span>${esc(modal.error)}</span></div>`;
  }
  body += kv;
  if (modal.data) {
    if (modal.data.error) {
      body += `<div class="notice error" style="margin-bottom:10px">${esc(String(modal.data.error))}</div>`;
    }
    const truncated = modal.data.truncated === true || modal.data.truncated === 1;
    body += `<div class="task-detail-output-label">任务输出${truncated ? "（已截断）" : ""}</div><pre class="console-output">${esc(
      typeof modal.data.output === "string" ? modal.data.output : ""
    )}</pre>`;
  } else if (modal.loading) {
    body += `<div class="notice info">正在读取任务详情…</div>`;
  }
  modalBody.innerHTML = body;
  modalActions.innerHTML = `
    <button class="btn btn-secondary" type="button" data-task-action="close">关闭</button>
    <button class="btn btn-secondary" type="button" data-task-action="refresh" ${modal.loading ? "disabled" : ""}>${icon("refresh", 14)} 刷新</button>
    ${active ? `<button class="btn btn-danger-soft" type="button" data-task-action="cancel">取消任务</button>` : ""}
  `;
}

async function loadTaskDetail(siteId, jobId) {
  const modal = state.taskModal;
  if (!modal || modal.siteId !== siteId || modal.jobId !== jobId) return;
  clearTaskDetailTimer();
  modal.loading = true;
  renderTaskModal();
  try {
    const data = await api(
      `/api/sites/${encodeURIComponent(siteId)}/jobs/${encodeURIComponent(jobId)}`
    );
    if (state.taskModal !== modal) return;
    modal.data = data.result || {};
    modal.error = null;
    modal.loading = false;
    renderTaskModal();
    if (isActiveJobStatus(modal.data.status)) {
      state.taskDetailTimer = setTimeout(() => {
        if (state.taskModal === modal && !modalLayer.hidden) {
          void loadTaskDetail(siteId, jobId);
        }
      }, 1500);
    }
  } catch (error) {
    if (state.taskModal !== modal) return;
    modal.loading = false;
    modal.error = error.message;
    renderTaskModal();
  }
}

function handleTaskModalAction(action) {
  const modal = state.taskModal;
  if (!modal) return;
  if (action === "close") {
    closeModal(false);
  } else if (action === "refresh") {
    void loadTaskDetail(modal.siteId, modal.jobId);
  } else if (action === "cancel") {
    void cancelTaskFromDetail();
  }
}

async function cancelTaskFromList(siteId, jobId) {
  const site = siteById(siteId);
  const ok = await showConfirm({
    title: "确认取消远端任务",
    message: `将向站点 ${site?.name || siteId} 下发 cancel_job 请求，取消任务 ${jobId}。`,
    confirmText: "确认取消",
    danger: true,
  });
  if (!ok) return;
  try {
    await api(
      `/api/sites/${encodeURIComponent(siteId)}/jobs/${encodeURIComponent(jobId)}/cancel`,
      { method: "POST", body: {} }
    );
    showToast(`已提交取消请求：${jobId}`, "success");
  } catch (error) {
    showToast(`取消任务失败：${error.message}`, "error");
  }
  await loadTasks();
}

async function cancelTaskFromDetail() {
  const modal = state.taskModal;
  if (!modal) return;
  const { siteId, jobId } = modal;
  const site = siteById(siteId);
  const ok = await showConfirm({
    title: "确认取消远端任务",
    message: `将向站点 ${site?.name || siteId} 下发 cancel_job 请求，取消任务 ${jobId}。`,
    confirmText: "确认取消",
    danger: true,
  });
  if (!ok) {
    openTaskDetail(siteId, jobId);
    return;
  }
  try {
    await api(
      `/api/sites/${encodeURIComponent(siteId)}/jobs/${encodeURIComponent(jobId)}/cancel`,
      { method: "POST", body: {} }
    );
    showToast(`已提交取消请求：${jobId}`, "success");
  } catch (error) {
    showToast(`取消任务失败：${error.message}`, "error");
  }
  await loadTasks();
  openTaskDetail(siteId, jobId);
}

/* ---------- Audit view ---------- */

function renderAuditView() {
  const rows = state.auditEntries
    .map(
      (entry) => `
      <tr>
        <td style="white-space:nowrap">${esc(fmtDateTime(entry.at))}</td>
        <td>${entry.siteId ? `<span class="site-id">#${esc(entry.siteId)}</span>` : '<span class="muted">—</span>'}</td>
        <td><code>${esc(entry.action)}</code></td>
        <td style="word-break:break-word">${esc(entry.detail || "—")}</td>
        <td>${entry.ok ? '<span class="badge success">成功</span>' : '<span class="badge danger">失败</span>'}</td>
      </tr>
    `
    )
    .join("");
  viewEl.innerHTML = `
    <div class="page-head">
      <div>
        <h1>审计日志</h1>
        <p>记录配置变更、Token 导入、命令执行与工具调用摘要；不记录 Token、密码、命令原文与完整请求体。</p>
      </div>
      <div class="page-actions">
        <button class="btn btn-secondary" type="button" data-action="load-audit">${icon("refresh", 14)} 刷新日志</button>
      </div>
    </div>
    <div class="card card-pad">
      ${
        state.auditLoading
          ? `<div class="empty-state"><strong>正在加载审计日志…</strong></div>`
          : state.auditEntries.length === 0
            ? `<div class="empty-state"><strong>暂无审计记录</strong>执行配置保存、命令调用或批量任务后会出现在这里。</div>`
            : `<div class="table-wrap"><table class="data-table"><thead><tr><th>时间</th><th>站点</th><th>动作</th><th>详情</th><th>结果</th></tr></thead><tbody>${rows}</tbody></table></div>`
      }
    </div>
  `;
}

async function loadAudit() {
  state.auditLoading = true;
  if (state.view === "audit") renderAuditView();
  try {
    const data = await api("/api/audit?limit=200");
    state.auditEntries = Array.isArray(data.entries) ? data.entries : [];
    state.auditLoaded = true;
  } catch (error) {
    showToast(`加载审计日志失败：${error.message}`, "error");
  } finally {
    state.auditLoading = false;
    if (state.view === "audit") renderAuditView();
  }
}

/* ---------- Drawer ---------- */

function openDrawer(siteId, tab = "overview", options = {}) {
  const site = siteById(siteId);
  if (!site) {
    showToast(`未知站点：${siteId}`, "error");
    return;
  }
  state.drawer = {
    siteId,
    tab,
    files: null,
    preview: null,
    jobs: null,
    jobDetail: null,
    tools: null,
    commandResult: null,
    rawResult: null,
    testResult: null,
    selectedTool: null,
  };
  drawerLayer.hidden = false;
  document.body.classList.add("drawer-open");
  renderDrawer();
  if (tab === "files") void loadFiles(site.workspace);
  if (tab === "jobs") void loadJobs();
  if (tab === "tools" && site.runtime.tools.length === 0) void refreshDrawerTools();
  if (options.focusToken) {
    setTimeout(() => {
      const input = drawerBody.querySelector('[name="token"]');
      input?.focus();
    }, 40);
  }
}

function closeDrawer() {
  drawerLayer.hidden = true;
  document.body.classList.remove("drawer-open");
  state.drawer = null;
}

function updateDrawerHeader(site) {
  drawerTitle.textContent = site.name;
  drawerStatus.className = `pill ${statusOf(site) === "online" ? "online" : statusOf(site) === "offline" ? "offline" : statusOf(site) === "disabled" ? "muted" : "pending"}`;
  drawerStatus.textContent = statusLabel(statusOf(site));
  drawerSub.textContent = `#${site.id} · ${site.endpoint} · 工作区 ${site.workspace}`;
}

function renderDrawer() {
  if (!state.drawer) return;
  const site = siteById(state.drawer.siteId);
  if (!site) {
    closeDrawer();
    return;
  }
  updateDrawerHeader(site);
  drawerTabs.innerHTML = DRAWER_TABS.map(
    ([tab, label]) =>
      `<button type="button" class="drawer-tab ${state.drawer.tab === tab ? "is-active" : ""}" data-drawer-tab="${tab}">${label}</button>`
  ).join("");
  renderDrawerBody();
}

function renderDrawerBody() {
  if (!state.drawer) return;
  const site = siteById(state.drawer.siteId);
  if (!site) return;
  const tab = state.drawer.tab;
  if (tab === "overview") drawerBody.innerHTML = drawerOverviewHtml(site);
  else if (tab === "command") drawerBody.innerHTML = drawerCommandHtml(site);
  else if (tab === "files") drawerBody.innerHTML = drawerFilesHtml(site);
  else if (tab === "jobs") drawerBody.innerHTML = drawerJobsHtml(site);
  else if (tab === "tools") drawerBody.innerHTML = drawerToolsHtml(site);
  else if (tab === "config") drawerBody.innerHTML = drawerConfigHtml(site);
}

function switchDrawerTab(tab) {
  if (!state.drawer) return;
  state.drawer.tab = tab;
  renderDrawer();
  const site = siteById(state.drawer.siteId);
  if (!site) return;
  if (tab === "files" && !state.drawer.files) void loadFiles(site.workspace);
  if (tab === "jobs" && !state.drawer.jobs) void loadJobs();
  if (tab === "tools" && !state.drawer.tools && site.runtime.tools.length === 0) void refreshDrawerTools();
}

function drawerOverviewHtml(site) {
  const rt = site.runtime;
  const status = rt.systemStatus;
  const tools = rt.tools;
  const kv = `
    <div class="kv-grid">
      <div class="kv-item"><div class="kv-label">状态</div><div class="kv-value">${statusPill(site)}</div></div>
      <div class="kv-item"><div class="kv-label">探测延迟</div><div class="kv-value">${esc(fmtMs(rt.latencyMs))}</div></div>
      <div class="kv-item"><div class="kv-label">服务端</div><div class="kv-value">${esc(rt.serverInfo ? `${rt.serverInfo.name} ${rt.serverInfo.version}`.trim() : "—")}</div></div>
      <div class="kv-item"><div class="kv-label">协议版本</div><div class="kv-value mono">${esc(rt.protocolVersion || "—")}</div></div>
      <div class="kv-item"><div class="kv-label">最近巡检</div><div class="kv-value">${esc(fmtDateTime(rt.lastCheckAt))} <span class="muted">(${esc(fmtRelative(rt.lastCheckAt))})</span></div></div>
      <div class="kv-item"><div class="kv-label">最近成功</div><div class="kv-value">${esc(fmtDateTime(rt.lastOkAt))}</div></div>
      <div class="kv-item"><div class="kv-label">Token</div><div class="kv-value">${site.hasToken ? esc(site.tokenSource || "已配置") : "未配置"}</div></div>
      <div class="kv-item"><div class="kv-label">调用超时 / TLS</div><div class="kv-value">${esc(String(site.timeoutMs))} ms · ${site.tlsVerify ? "校验 TLS" : "不校验 TLS（自签）"}</div></div>
      <div class="kv-item"><div class="kv-label">远端工作区</div><div class="kv-value mono">${esc(status?.workspace || site.workspace)}</div></div>
      <div class="kv-item"><div class="kv-label">权限开关</div><div class="kv-value">exec=${status?.exec_enabled === true ? "on" : status?.exec_enabled === false ? "off" : "—"} · write=${status?.files_write_enabled === true ? "on" : status?.files_write_enabled === false ? "off" : "—"} · deploy=${status?.deploy_enabled === true ? "on" : status?.deploy_enabled === false ? "off" : "—"}</div></div>
    </div>
  `;
  return `
    ${rt.error ? `<div class="notice error" style="margin-bottom:14px">${icon("alert", 14)} <span>${esc(rt.error)}</span></div>` : ""}
    <section class="drawer-section">
      <h3>运行状态 <button class="btn btn-sm btn-secondary" type="button" data-action="drawer-refresh">${icon("refresh", 13)} 刷新站点</button></h3>
      ${kv}
    </section>
    <section class="drawer-section">
      <h3>system_status</h3>
      <pre class="code-block">${esc(JSON.stringify(status ?? { hint: "尚无数据" }, null, 2))}</pre>
    </section>
    <section class="drawer-section">
      <h3>工具列表 <span class="muted" style="font-weight:400;font-size:12px">${tools.length} 个</span></h3>
      <div class="tool-chips">${tools.length ? tools.map((tool) => `<span class="chip">${esc(tool.name)}</span>`).join("") : '<span class="muted">尚未获取工具列表；点击“刷新站点”或进入“工具”页获取。</span>'}</div>
    </section>
    ${
      rt.instructions
        ? `<section class="drawer-section"><h3>服务端说明</h3><pre class="code-block light">${esc(rt.instructions)}</pre></section>`
        : ""
    }
  `;
}

function commandResultHtml() {
  const result = state.drawer?.commandResult;
  if (!result) {
    return `<div class="empty-state"><strong>尚无执行结果</strong>提交命令后，将在此显示任务状态、退出码与完整输出。</div>`;
  }
  if (result.error) {
    return `<div class="notice error">${icon("alert", 14)} <span>${esc(result.error)}</span></div>`;
  }
  const job = result.job;
  const statusCls = job.status === "succeeded" && (job.exit_code === 0 || job.exit_code == null) ? "online" : "offline";
  return `
    <div class="console-meta">
      <span class="pill ${statusCls}">${esc(job.status)}</span>
      <span class="badge muted">exit=${esc(job.exit_code === null || job.exit_code === undefined ? "—" : String(job.exit_code))}</span>
      <span class="badge muted">耗时 ${esc(fmtDuration(result.durationMs))}</span>
      <span class="badge muted">job ${esc(job.id)}</span>
      ${job.truncated ? '<span class="badge warn">输出已截断</span>' : ""}
      <span class="muted" style="font-size:12px">${esc(fmtDateTime(result.at))}</span>
    </div>
    ${job.error ? `<div class="notice error" style="margin-bottom:8px">${esc(job.error)}</div>` : ""}
    <pre class="console-output">${esc(job.output || "")}</pre>
  `;
}

function drawerCommandHtml(site) {
  return `
    <form id="drawer-command-form">
      <div class="form-grid">
        <div class="form-field full">
          <label for="drawer-command-input">命令（bash -lc）</label>
          <textarea class="textarea mono" id="drawer-command-input" placeholder="hostname; uptime">hostname; id -un; uptime</textarea>
          <span class="hint">命令以站点用户的完整操作系统权限执行，写操作前请确认影响范围。</span>
        </div>
        <div class="form-field">
          <label for="drawer-command-cwd">工作目录</label>
          <input class="input mono" id="drawer-command-cwd" type="text" value="${esc(site.workspace)}" spellcheck="false" />
        </div>
        <div class="form-field">
          <label for="drawer-command-timeout">命令超时（秒）</label>
          <input class="input" id="drawer-command-timeout" type="number" min="5" max="600" step="5" value="60" />
        </div>
      </div>
      <div class="form-actions">
        <button class="btn btn-primary" type="submit">${icon("play", 14)} 执行命令</button>
      </div>
    </form>
    <section class="drawer-section" style="margin-top:16px">
      <h3>执行结果</h3>
      <div id="command-result">${commandResultHtml()}</div>
    </section>
  `;
}

function joinPosix(base, name) {
  if (!base || base === "/") return `/${name}`;
  return `${base.replace(/\/+$/, "")}/${name}`;
}

function parentPosix(path) {
  const normalized = path.replace(/\/+$/, "");
  const index = normalized.lastIndexOf("/");
  if (index <= 0) return "/";
  return normalized.slice(0, index) || "/";
}

function isUnderWorkspace(path, workspace) {
  const ws = workspace.replace(/\/+$/, "");
  return path === workspace || path === ws || path.startsWith(`${ws}/`);
}

function normalizeFileEntries(result) {
  let list = null;
  if (Array.isArray(result)) list = result;
  else if (result && Array.isArray(result.entries)) list = result.entries;
  if (!list) return null;
  const entries = [];
  for (const item of list) {
    if (typeof item === "string") {
      entries.push({ name: item, directory: false, symlink: false });
    } else if (item && typeof item === "object" && typeof item.name === "string") {
      entries.push({
        name: item.name,
        directory: item.directory === true || item.isDirectory === true || item.type === "directory",
        symlink: item.symlink === true || item.isSymlink === true,
      });
    }
  }
  return entries;
}

function filesPanelHtml(site) {
  const files = state.drawer?.files;
  if (!files) return `<div class="empty-state"><strong>尚未浏览文件</strong>点击“浏览”读取站点工作区目录。</div>`;
  if (files.loading) return `<div class="empty-state"><strong>正在读取目录…</strong>${esc(files.path)}</div>`;
  if (files.error) return `<div class="notice error">${icon("alert", 14)} <span>${esc(files.error)}</span></div>`;
  if (!files.entries || files.entries.length === 0) {
    return `<div class="empty-state"><strong>目录为空</strong>${esc(files.path)}</div>`;
  }
  const rows = files.entries
    .map((entry) => {
      const target = joinPosix(files.path, entry.name);
      return `
        <button type="button" class="file-row ${entry.directory ? "is-dir" : ""}" data-action="file-open" data-path="${esc(target)}" data-dir="${entry.directory ? "1" : "0"}">
          ${icon(entry.directory ? "folder" : "file", 15)}
          <span class="file-name">${esc(entry.name)}</span>
          <span class="badge ${entry.directory ? "primary" : "muted"}">${entry.directory ? "目录" : entry.symlink ? "链接" : "文件"}</span>
        </button>
      `;
    })
    .join("");
  return `<div class="file-list">${rows}</div>`;
}

function filePreviewHtml() {
  const preview = state.drawer?.preview;
  if (!preview) return "";
  if (preview.loading) {
    return `<div class="file-preview"><div class="file-preview-head"><span>${esc(preview.path)}</span><span>读取中…</span></div><div class="empty-state">正在读取文件内容…</div></div>`;
  }
  if (preview.error) {
    return `<div class="file-preview"><div class="file-preview-head"><span>${esc(preview.path)}</span><span>读取失败</span></div><div class="notice error" style="margin:12px">${esc(preview.error)}</div></div>`;
  }
  return `<div class="file-preview"><div class="file-preview-head"><span>${esc(preview.path)}</span><span>${esc(preview.meta || "")}</span></div><pre>${esc(preview.text || "")}</pre></div>`;
}

function drawerFilesHtml(site) {
  const currentPath = state.drawer?.files?.path || site.workspace;
  const atRoot = !isUnderWorkspace(currentPath, site.workspace) || currentPath === site.workspace;
  return `
    <form class="file-toolbar" id="drawer-files-form">
      <input class="input mono" id="drawer-files-path" type="text" value="${esc(currentPath)}" spellcheck="false" placeholder="${esc(site.workspace)}" />
      <button class="btn btn-primary btn-sm" type="submit">浏览</button>
      <button class="btn btn-secondary btn-sm" type="button" data-action="file-up" ${atRoot ? "disabled" : ""} title="上级目录">${icon("arrowUp", 13)} 上级</button>
      <button class="btn btn-secondary btn-sm" type="button" data-action="file-workspace" title="回到工作区根目录">${icon("home", 13)} 工作区</button>
    </form>
    <div id="files-panel">${filesPanelHtml(site)}</div>
    <div id="file-preview">${filePreviewHtml()}</div>
  `;
}

function updateFilesPanel() {
  if (!state.drawer) return;
  const site = siteById(state.drawer.siteId);
  if (!site) return;
  const panel = $("#files-panel");
  if (panel) panel.innerHTML = filesPanelHtml(site);
  const preview = $("#file-preview");
  if (preview) preview.innerHTML = filePreviewHtml();
  const upButton = drawerBody.querySelector('[data-action="file-up"]');
  const currentPath = state.drawer.files?.path || site.workspace;
  if (upButton) {
    const atRoot = !isUnderWorkspace(currentPath, site.workspace) || currentPath === site.workspace;
    upButton.disabled = atRoot;
  }
}

async function loadFiles(path) {
  if (!state.drawer) return;
  const drawer = state.drawer;
  const site = siteById(drawer.siteId);
  if (!site) return;
  const target = path.trim() || site.workspace;
  drawer.files = { path: target, loading: true, entries: null, error: null };
  drawer.preview = null;
  const input = $("#drawer-files-path");
  if (input) input.value = target;
  updateFilesPanel();
  try {
    const data = await api(`/api/sites/${encodeURIComponent(drawer.siteId)}/files?path=${encodeURIComponent(target)}`);
    if (state.drawer !== drawer) return;
    const entries = normalizeFileEntries(data.result);
    drawer.files = {
      path: data.path || target,
      loading: false,
      entries,
      error: entries === null ? "服务端返回了无法识别的文件列表" : null,
    };
  } catch (error) {
    if (state.drawer === drawer) {
      drawer.files = { path: target, loading: false, entries: null, error: error.message };
    }
  }
  updateFilesPanel();
}

function updateFilePreview() {
  const preview = $("#file-preview");
  if (preview) preview.innerHTML = filePreviewHtml();
  const input = $("#drawer-files-path");
  if (input && state.drawer?.files) input.value = state.drawer.files.path;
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
      const meta = result.truncated === true ? "已截断" : typeof result.size === "number" ? `${result.size} bytes` : "";
      return { text, meta };
    }
    return { text: JSON.stringify(result, null, 2), meta: "" };
  }
  return { text: String(result ?? ""), meta: "" };
}

async function loadFile(path) {
  if (!state.drawer) return;
  const drawer = state.drawer;
  drawer.preview = { path, loading: true, text: "", meta: "", error: null };
  updateFilePreview();
  try {
    const data = await api(
      `/api/sites/${encodeURIComponent(drawer.siteId)}/file?path=${encodeURIComponent(path)}&offset=0&limit=65536`
    );
    if (state.drawer !== drawer) return;
    const content = fileContentFromResult(data.result);
    drawer.preview = { path, loading: false, text: content.text, meta: content.meta, error: null };
  } catch (error) {
    if (state.drawer === drawer) drawer.preview = { path, loading: false, text: "", meta: "", error: error.message };
  }
  updateFilePreview();
}

function jobStatusClass(status) {
  const value = String(status || "").toLowerCase();
  if (["succeeded", "success", "done", "completed"].includes(value)) return "online";
  if (["failed", "error", "timeout"].includes(value)) return "offline";
  if (["queued", "running", "pending", "started"].includes(value)) return "pending";
  return "muted";
}

function jobsPanelHtml() {
  const jobs = state.drawer?.jobs;
  if (!jobs) return `<div class="empty-state"><strong>尚未加载任务</strong>点击“刷新任务”读取远端 list_jobs。</div>`;
  if (jobs.loading) return `<div class="empty-state"><strong>正在加载任务列表…</strong></div>`;
  if (jobs.error) return `<div class="notice error">${icon("alert", 14)} <span>${esc(jobs.error)}</span></div>`;
  const allItems = Array.isArray(jobs.items) ? [...jobs.items] : [];
  if (allItems.length === 0) return `<div class="empty-state"><strong>暂无任务</strong>该站点当前没有 MCP 任务记录。</div>`;
  allItems.sort((a, b) => jobCreatedMs(b.created) - jobCreatedMs(a.created));
  const activeCount = allItems.filter((job) => isActiveJobStatus(job.status)).length;
  const historyCount = allItems.length - activeCount;
  const filter = jobs.filter || "all";
  const filtered = allItems.filter((job) => taskMatchesFilter(job, filter));
  const filterButtons = `
    <div class="job-filter-row">
      <button type="button" class="preset-chip ${filter === "all" ? "is-active" : ""}" data-action="jobs-filter" data-filter="all">全部 ${allItems.length}</button>
      <button type="button" class="preset-chip ${filter === "active" ? "is-active" : ""}" data-action="jobs-filter" data-filter="active">在途 ${activeCount}</button>
      <button type="button" class="preset-chip ${filter === "history" ? "is-active" : ""}" data-action="jobs-filter" data-filter="history">历史 ${historyCount}</button>
    </div>
  `;
  if (filtered.length === 0) {
    return `${filterButtons}<div class="empty-state"><strong>没有符合条件的任务</strong>切换“全部 / 在途 / 历史”查看其他任务。</div>`;
  }
  const rows = filtered
    .map((job) => {
      const id = typeof job.id === "string" ? job.id : "";
      const status = String(job.status ?? "unknown");
      const active = isActiveJobStatus(status);
      const extra = active
        ? `<span class="muted" style="font-size:11.5px">${esc(jobAgeText(job.created))}</span>`
        : `${job.truncated === true || job.truncated === 1 ? '<span class="badge warn">截断</span>' : ""}`;
      return `
        <tr>
          <td><code>${esc(id)}</code></td>
          <td>${jobStatusPill(status)}</td>
          <td style="white-space:nowrap">${esc(fmtCreated(job.created))}</td>
          <td>${job.exit_code === null || job.exit_code === undefined ? "—" : esc(String(job.exit_code))}</td>
          <td style="white-space:nowrap">${extra || "—"}</td>
          <td>
            <div class="row-actions">
              <button class="btn btn-sm btn-secondary" type="button" data-action="job-view" data-job-id="${esc(id)}">查看输出</button>
              ${active ? `<button class="btn btn-sm btn-danger-soft" type="button" data-action="job-cancel" data-job-id="${esc(id)}">取消</button>` : ""}
            </div>
          </td>
        </tr>
      `;
    })
    .join("");
  return `${filterButtons}<div class="table-wrap"><table class="data-table"><thead><tr><th>任务 ID</th><th>状态</th><th>创建时间</th><th>退出码</th><th>运行 / 截断</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function jobDetailHtml() {
  const detail = state.drawer?.jobDetail;
  if (!detail) return "";
  if (detail.loading) return `<div class="notice info">正在读取任务 ${esc(detail.path)} 的输出…</div>`;
  if (detail.error) return `<div class="notice error">${esc(detail.error)}</div>`;
  const job = detail.result || {};
  const status = String(job.status ?? "unknown");
  const active = isActiveJobStatus(status);
  const kv = `
    <div class="kv-grid" style="margin-top:12px">
      <div class="kv-item"><div class="kv-label">状态</div><div class="kv-value">${jobStatusPill(status)}${active ? ` <span class="muted" style="font-size:11.5px">${esc(jobAgeText(job.created))}</span>` : ""}</div></div>
      <div class="kv-item"><div class="kv-label">任务 ID</div><div class="kv-value mono">${esc(detail.path)}</div></div>
      <div class="kv-item"><div class="kv-label">创建时间</div><div class="kv-value">${esc(fmtCreated(job.created))}</div></div>
      <div class="kv-item"><div class="kv-label">退出码</div><div class="kv-value">${job.exit_code === null || job.exit_code === undefined ? "—" : esc(String(job.exit_code))}</div></div>
      <div class="kv-item"><div class="kv-label">actor</div><div class="kv-value mono">${esc(job.actor || "—")}</div></div>
      <div class="kv-item"><div class="kv-label">peer_ip</div><div class="kv-value mono">${esc(job.peer_ip || "—")}</div></div>
      <div class="kv-item"><div class="kv-label">输出截断</div><div class="kv-value">${job.truncated === true || job.truncated === 1 ? "是" : "否"}</div></div>
    </div>
  `;
  return `
    <div class="drawer-section" style="margin-top:12px">
      <h3>任务详情</h3>
      ${kv}
      ${job.error ? `<div class="notice error" style="margin-bottom:8px">${esc(job.error)}</div>` : ""}
      <div class="task-detail-output-label">任务输出</div>
      <pre class="console-output">${esc(typeof job.output === "string" ? job.output : "")}</pre>
    </div>
  `;
}

function drawerJobsHtml() {
  return `
    <section class="drawer-section">
      <h3>远端任务 <button class="btn btn-sm btn-secondary" type="button" data-action="jobs-refresh">${icon("refresh", 13)} 刷新任务</button></h3>
      <div id="jobs-panel">${jobsPanelHtml()}</div>
      <div id="job-detail">${jobDetailHtml()}</div>
    </section>
  `;
}

async function loadJobs() {
  if (!state.drawer) return;
  const drawer = state.drawer;
  const previousFilter = drawer.jobs?.filter || "all";
  drawer.jobs = { loading: true, items: [], error: null, filter: previousFilter };
  const panel = $("#jobs-panel");
  if (panel) panel.innerHTML = jobsPanelHtml();
  try {
    const data = await api(`/api/sites/${encodeURIComponent(drawer.siteId)}/jobs`);
    if (state.drawer !== drawer) return;
    drawer.jobs = {
      loading: false,
      items: Array.isArray(data.jobs) ? data.jobs : [],
      error: null,
      filter: previousFilter,
    };
  } catch (error) {
    if (state.drawer === drawer) {
      drawer.jobs = { loading: false, items: [], error: error.message, filter: previousFilter };
    }
  }
  const current = $("#jobs-panel");
  if (current) current.innerHTML = jobsPanelHtml();
}

async function viewJob(jobId) {
  if (!state.drawer) return;
  const drawer = state.drawer;
  drawer.jobDetail = { path: jobId, loading: true, result: null, error: null };
  const detail = $("#job-detail");
  if (detail) detail.innerHTML = jobDetailHtml();
  try {
    const data = await api(`/api/sites/${encodeURIComponent(drawer.siteId)}/jobs/${encodeURIComponent(jobId)}`);
    if (state.drawer !== drawer) return;
    drawer.jobDetail = { path: jobId, loading: false, result: data.result, error: null };
  } catch (error) {
    if (state.drawer === drawer) drawer.jobDetail = { path: jobId, loading: false, result: null, error: error.message };
  }
  const current = $("#job-detail");
  if (current) current.innerHTML = jobDetailHtml();
}

async function cancelJob(jobId) {
  if (!state.drawer) return;
  const site = siteById(state.drawer.siteId);
  if (!site) return;
  const ok = await showConfirm({
    title: "确认取消远端任务",
    message: `将向站点 ${site.name} 下发 cancel_job 请求，取消任务 ${jobId}。`,
    confirmText: "确认取消",
    danger: true,
  });
  if (!ok) return;
  try {
    await api(`/api/sites/${encodeURIComponent(site.id)}/jobs/${encodeURIComponent(jobId)}/cancel`, { method: "POST", body: {} });
    showToast(`已提交取消请求：${jobId}`, "success");
    await loadJobs();
  } catch (error) {
    showToast(`取消任务失败：${error.message}`, "error");
  }
}

function toolsForDrawer(site) {
  const tools = state.drawer?.tools;
  return Array.isArray(tools) && tools.length > 0 ? tools : site.runtime.tools;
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
    case "stage_release":
      return { app: "", version: "", archive_base64: "" };
    case "activate_release":
      return { app: "", version: "" };
    default:
      return {};
  }
}

function toolsListHtml(tools) {
  if (!tools || tools.length === 0) {
    return `<div class="empty-state"><strong>暂无工具列表</strong>点击“刷新工具”读取远端 tools/list。</div>`;
  }
  return tools
    .map(
      (tool) => `
      <details class="tool-item" style="border:1px solid var(--line);border-radius:10px;padding:9px 12px;margin-bottom:8px;background:var(--panel-soft)">
        <summary style="cursor:pointer;font-weight:600;font-size:13px">
          <code>${esc(tool.name)}</code>
          ${tool.description ? `<span class="muted" style="font-weight:400;font-size:12px;margin-left:6px">${esc(tool.description)}</span>` : ""}
        </summary>
        <pre class="code-block light" style="margin-top:8px;max-height:220px">${esc(JSON.stringify(tool.inputSchema ?? {}, null, 2))}</pre>
      </details>
    `
    )
    .join("");
}

function toolResultHtml() {
  const raw = state.drawer?.rawResult;
  if (!raw) {
    return `<div class="empty-state"><strong>尚无调用结果</strong>选择工具并填写 JSON 参数后调用，结果将在此展示。</div>`;
  }
  if (raw.loading) return `<div class="notice info">正在调用 ${esc(raw.tool)}…</div>`;
  if (!raw.ok) return `<div class="notice error">${icon("alert", 14)} <span>${esc(raw.error)}</span></div>`;
  const result = raw.result;
  const text = typeof result === "string" ? result : JSON.stringify(result, null, 2);
  return `
    <div class="console-meta">
      <span class="pill online">调用成功</span>
      <span class="badge muted">${esc(raw.tool)}</span>
      <span class="badge muted">${esc(fmtMs(raw.latencyMs))}</span>
      <span class="muted" style="font-size:12px">${esc(fmtDateTime(raw.at))}</span>
    </div>
    <pre class="code-block">${esc(text ?? "null")}</pre>
  `;
}

function drawerToolsHtml(site) {
  const tools = toolsForDrawer(site);
  const names = tools.length > 0 ? tools.map((tool) => tool.name) : state.snapshot?.availableTools || [];
  const selected = state.drawer?.selectedTool && names.includes(state.drawer.selectedTool) ? state.drawer.selectedTool : names[0] || "";
  const defaultArgs = selected ? JSON.stringify(defaultArgsFor(selected, site), null, 2) : "{}";
  return `
    <section class="drawer-section">
      <h3>已暴露工具 <button class="btn btn-sm btn-secondary" type="button" data-action="tools-refresh">${icon("refresh", 13)} 刷新工具</button></h3>
      <div id="tools-list">${toolsListHtml(tools)}</div>
    </section>
    <section class="drawer-section">
      <h3>原始工具调用</h3>
      <form id="drawer-tool-form">
        <div class="form-grid">
          <div class="form-field full">
            <label for="drawer-tool-select">工具</label>
            <select class="select mono" id="drawer-tool-select" ${names.length === 0 ? "disabled" : ""}>
              ${names.map((name) => `<option value="${esc(name)}" ${name === selected ? "selected" : ""}>${esc(name)}</option>`).join("")}
            </select>
          </div>
          <div class="form-field full">
            <label for="drawer-tool-args">arguments（JSON 对象）</label>
            <textarea class="textarea mono" id="drawer-tool-args" spellcheck="false">${esc(defaultArgs)}</textarea>
            <span class="hint">按工具 schema 填写；写操作（${[...MUTATING_TOOLS].join(" / ")}）会弹窗确认。</span>
          </div>
        </div>
        <div class="form-actions">
          <button class="btn btn-primary" type="submit" ${names.length === 0 ? "disabled" : ""}>${icon("play", 14)} 调用工具</button>
        </div>
      </form>
      <div id="tool-result" style="margin-top:14px">${toolResultHtml()}</div>
    </section>
  `;
}

async function refreshDrawerTools() {
  if (!state.drawer) return;
  const drawer = state.drawer;
  try {
    const data = await api(`/api/sites/${encodeURIComponent(drawer.siteId)}/tools`);
    if (state.drawer !== drawer) return;
    drawer.tools = Array.isArray(data.tools) ? data.tools : [];
    drawer.selectedTool = null;
    if (drawer.tab === "tools") renderDrawerBody();
    showToast(`已获取 ${drawer.tools.length} 个工具`, "success");
  } catch (error) {
    showToast(`获取工具列表失败：${error.message}`, "error");
  }
}

function drawerConfigHtml(site) {
  return `
    <form id="drawer-config-form">
      <div class="form-grid">
        <div class="form-field">
          <label for="drawer-cfg-name">站点名称</label>
          <input class="input" id="drawer-cfg-name" name="name" type="text" maxlength="64" value="${esc(site.name)}" />
        </div>
        <div class="form-field">
          <label>选项</label>
          <div class="inline-fields" style="min-height:35px">
            <label class="checkbox-row"><input name="enabled" type="checkbox" ${site.enabled ? "checked" : ""} /> 启用自动巡检</label>
            <label class="checkbox-row"><input name="tlsVerify" type="checkbox" ${site.tlsVerify ? "checked" : ""} /> 校验 TLS</label>
          </div>
        </div>
        <div class="form-field full">
          <label for="drawer-cfg-endpoint">MCP Endpoint</label>
          <input class="input mono" id="drawer-cfg-endpoint" name="endpoint" type="url" value="${esc(site.endpoint)}" spellcheck="false" />
        </div>
        <div class="form-field">
          <label for="drawer-cfg-workspace">工作区根目录</label>
          <input class="input mono" id="drawer-cfg-workspace" name="workspace" type="text" value="${esc(site.workspace)}" spellcheck="false" />
        </div>
        <div class="form-field">
          <label for="drawer-cfg-timeout">调用超时（毫秒）</label>
          <input class="input" id="drawer-cfg-timeout" name="timeoutMs" type="number" min="1000" max="600000" step="1000" value="${site.timeoutMs}" />
        </div>
        <div class="form-field full">
          <label for="drawer-cfg-token">admin token</label>
          <input class="input mono" id="drawer-cfg-token" name="token" type="password" autocomplete="new-password" placeholder="${site.hasToken ? "已配置（留空保持不变）" : "请输入 admin token"}" />
          <span class="hint">${esc(tokenStateText(site))}</span>
          ${site.hasToken ? `<label class="checkbox-row"><input name="clearToken" type="checkbox" /> 清除已保存的 Token</label>` : ""}
        </div>
      </div>
      <div id="drawer-test-result" style="margin-top:12px">${drawerTestResultHtml()}</div>
      <div class="form-actions">
        <button class="btn btn-secondary" type="button" data-action="drawer-test">测试连接</button>
        <button class="btn btn-primary" type="submit">保存配置</button>
      </div>
    </form>
  `;
}

function drawerTestResultHtml() {
  const result = state.drawer?.testResult;
  if (!result) return "";
  if (result.loading) return `<div class="notice info">正在测试连接…</div>`;
  if (result.error) return `<div class="notice error">${icon("alert", 14)} <span>连接失败：${esc(result.error)}</span></div>`;
  const data = result.data;
  const info = data.serverInfo ? `${data.serverInfo.name} ${data.serverInfo.version}`.trim() : "MCP";
  return `<div class="notice success">${icon("check", 14)} <span>连接成功：${esc(info)} · ${esc(String(data.toolCount))} 个工具 · ${esc(fmtMs(data.latencyMs))}</span></div>`;
}

function readDrawerConfigForm() {
  const form = $("#drawer-config-form");
  if (!form) return null;
  const value = (name) => form.elements.namedItem(name);
  const token = value("token")?.value.trim() || "";
  const clearToken = value("clearToken")?.checked === true;
  const patch = {
    name: value("name").value.trim(),
    endpoint: value("endpoint").value.trim(),
    workspace: value("workspace").value.trim(),
    timeoutMs: Number(value("timeoutMs").value),
    tlsVerify: value("tlsVerify").checked,
    enabled: value("enabled").checked,
  };
  if (clearToken) patch.clearToken = true;
  else if (token) patch.token = token;
  return patch;
}

async function saveDrawerConfig() {
  if (!state.drawer) return;
  const site = siteById(state.drawer.siteId);
  if (!site) return;
  const patch = readDrawerConfigForm();
  if (!patch) return;
  const problem = validateSitePatch(patch);
  if (problem) {
    showToast(problem, "error");
    return;
  }
  if (patch.clearToken) {
    const ok = await showConfirm({
      title: "确认清除 Token",
      message: `将清除站点 ${site.name} 已保存的 admin token，清除后无法巡检该站点。`,
      confirmText: "确认清除并保存",
      danger: true,
    });
    if (!ok) return;
  }
  try {
    const next = await api(`/api/sites/${encodeURIComponent(site.id)}`, { method: "PUT", body: patch });
    applySnapshot(next);
    if (state.drawer) {
      state.drawer.testResult = null;
      renderDrawer();
    }
    showToast("站点配置已保存", "success");
  } catch (error) {
    showToast(`保存失败：${error.message}`, "error");
  }
}

async function testDrawerConfig() {
  if (!state.drawer) return;
  const site = siteById(state.drawer.siteId);
  if (!site) return;
  const patch = readDrawerConfigForm();
  if (!patch) return;
  const drawer = state.drawer;
  drawer.testResult = { loading: true };
  const resultEl = $("#drawer-test-result");
  if (resultEl) resultEl.innerHTML = drawerTestResultHtml();
  try {
    const data = await api(`/api/sites/${encodeURIComponent(site.id)}/test`, { method: "POST", body: patch });
    if (state.drawer !== drawer) return;
    drawer.testResult = { data };
  } catch (error) {
    if (state.drawer !== drawer) return;
    drawer.testResult = { error: error.message };
  }
  const current = $("#drawer-test-result");
  if (current) current.innerHTML = drawerTestResultHtml();
}

/* ---------- Actions ---------- */

async function refreshAll() {
  if (state.loading) return;
  state.loading = true;
  updateHeader();
  try {
    const snapshot = await api("/api/refresh", { method: "POST", body: {} });
    applySnapshot(snapshot);
    showToast(`巡检完成：${snapshot.cluster.online}/${snapshot.cluster.enabled} 个站点在线`, "success");
  } catch (error) {
    showToast(`巡检失败：${error.message}`, "error");
  } finally {
    state.loading = false;
    updateHeader();
  }
}

async function refreshSite(siteId, button) {
  if (button) button.disabled = true;
  try {
    const snapshot = await api("/api/refresh", { method: "POST", body: { ids: [siteId] } });
    applySnapshot(snapshot);
    const site = snapshot.sites.find((item) => item.id === siteId);
    if (site) {
      showToast(
        site.runtime.online ? `${site.name} 在线 · ${fmtMs(site.runtime.latencyMs)}` : `${site.name} 巡检失败：${site.runtime.error || "未知错误"}`,
        site.runtime.online ? "success" : "error"
      );
    }
  } catch (error) {
    showToast(`巡检失败：${error.message}`, "error");
  } finally {
    if (button) button.disabled = false;
  }
}

async function submitCommand(button) {
  if (!state.drawer) return;
  const site = siteById(state.drawer.siteId);
  if (!site) return;
  const command = $("#drawer-command-input")?.value.trim() || "";
  if (!command) {
    showToast("命令不能为空", "error");
    return;
  }
  const cwd = $("#drawer-command-cwd")?.value.trim() || "";
  const timeoutSec = Number($("#drawer-command-timeout")?.value);
  if (!Number.isFinite(timeoutSec) || timeoutSec < 5 || timeoutSec > 600) {
    showToast("命令超时需在 5 ~ 600 秒之间", "error");
    return;
  }
  const ok = await showConfirm({
    title: "确认执行远端命令",
    message: `将在站点 ${site.name}（${site.workspace}）执行以下命令，请确认影响范围。`,
    detail: command,
    confirmText: "确认执行",
    danger: true,
  });
  if (!ok) return;
  const drawer = state.drawer;
  drawer.commandResult = { loading: true };
  const resultEl = $("#command-result");
  if (resultEl) resultEl.innerHTML = `<div class="notice info">正在远端执行，等待任务完成…</div>`;
  if (button) {
    button.disabled = true;
    button.classList.add("is-loading");
  }
  const started = Date.now();
  try {
    const data = await api(`/api/sites/${encodeURIComponent(site.id)}/command`, {
      method: "POST",
      body: { command, cwd: cwd || undefined, timeoutSec },
    });
    if (state.drawer !== drawer) return;
    drawer.commandResult = { job: data.job, durationMs: Date.now() - started, at: Date.now() };
  } catch (error) {
    if (state.drawer !== drawer) return;
    drawer.commandResult = { error: error.message };
  } finally {
    if (button) {
      button.disabled = false;
      button.classList.remove("is-loading");
    }
  }
  const current = $("#command-result");
  if (current) current.innerHTML = commandResultHtml();
}

async function submitRawTool(button) {
  if (!state.drawer) return;
  const site = siteById(state.drawer.siteId);
  if (!site) return;
  const tool = $("#drawer-tool-select")?.value || "";
  if (!tool) {
    showToast("请选择工具", "error");
    return;
  }
  let args;
  try {
    args = JSON.parse($("#drawer-tool-args")?.value || "{}");
  } catch {
    showToast("arguments 不是合法 JSON", "error");
    return;
  }
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    showToast("arguments 必须是 JSON 对象", "error");
    return;
  }
  if (MUTATING_TOOLS.has(tool)) {
    const ok = await showConfirm({
      title: `确认调用写操作工具 ${tool}`,
      message: `该工具可能修改站点 ${site.name} 的文件、任务或发布状态，请确认参数无误。`,
      detail: JSON.stringify(args, null, 2),
      confirmText: "确认调用",
      danger: true,
    });
    if (!ok) return;
  }
  const drawer = state.drawer;
  drawer.rawResult = { loading: true, tool };
  const resultEl = $("#tool-result");
  if (resultEl) resultEl.innerHTML = toolResultHtml();
  if (button) button.disabled = true;
  try {
    const data = await api(`/api/sites/${encodeURIComponent(site.id)}/call`, {
      method: "POST",
      body: { tool, arguments: args },
    });
    if (state.drawer !== drawer) return;
    drawer.rawResult = { ok: true, tool, result: data.result, latencyMs: data.latencyMs, at: data.at };
  } catch (error) {
    if (state.drawer !== drawer) return;
    drawer.rawResult = { ok: false, tool, error: error.message };
  } finally {
    if (button) button.disabled = false;
  }
  const current = $("#tool-result");
  if (current) current.innerHTML = toolResultHtml();
}

/* ---------- Event handlers ---------- */

function onViewClick(event) {
  const navButton = event.target.closest("[data-nav]");
  if (navButton) {
    switchView(navButton.dataset.nav);
    return;
  }
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const action = target.dataset.action;
  if (action === "open-site") {
    openDrawer(target.dataset.site, "overview");
  } else if (action === "open-config") {
    openDrawer(target.dataset.site, "config", { focusToken: !siteById(target.dataset.site)?.hasToken });
  } else if (action === "open-add-node") {
    void openAddNodeDialog();
  } else if (action === "delete-config-site") {
    void deleteCustomSite(target.dataset.site);
  } else if (action === "refresh-site") {
    void refreshSite(target.dataset.site, target);
  } else if (action === "test-config-site") {
    void testConfigSite(target.dataset.site, target);
  } else if (action === "import-tokens") {
    void importLocalTokens(false);
  } else if (action === "import-tokens-overwrite") {
    void importLocalTokens(true);
  } else if (action === "batch-preset") {
    const commandInput = $("#batch-command");
    if (commandInput) commandInput.value = target.dataset.command || "";
  } else if (action === "batch-select") {
    state.batchActiveId = target.dataset.jobId;
    updateBatchResults();
    const job = state.batchJobs.find((item) => item.id === state.batchActiveId);
    if (job?.status === "running") ensureBatchPolling(job.id);
  } else if (action === "batch-refresh-jobs") {
    void loadBatchJobs();
  } else if (action === "load-audit") {
    void loadAudit();
  } else if (action === "task-filter") {
    state.tasks.filter = target.dataset.filter || "all";
    updateTasksDom();
  } else if (action === "task-refresh") {
    void loadTasks();
  } else if (action === "task-open") {
    openTaskDetail(target.dataset.site, target.dataset.job);
  } else if (action === "task-cancel") {
    void cancelTaskFromList(target.dataset.site, target.dataset.job);
  }
}

function onViewChange(event) {
  if (event.target.id === "task-site-filter") {
    state.tasks.siteId = event.target.value;
    updateTasksDom();
  } else if (event.target.id === "task-auto") {
    state.tasks.auto = event.target.checked;
    if (state.tasks.auto) void loadTasks();
    else stopTaskPolling();
    updateTasksDom();
  }
}

function onViewInput(event) {
  if (event.target.id === "login-token") {
    const button = $("#login-submit");
    if (button && button.dataset.loading !== "1") {
      button.disabled = !event.target.value.trim();
    }
  } else if (event.target.id === "task-search") {
    state.tasks.search = event.target.value;
    updateTasksDom();
  }
}

function onViewSubmit(event) {
  if (event.target.id === "login-form") {
    event.preventDefault();
    void submitLogin();
  } else if (event.target.id === "config-form") {
    event.preventDefault();
    void saveConfigForm();
  } else if (event.target.id === "batch-form") {
    event.preventDefault();
    void runBatchForm();
  }
}

function onDrawerClick(event) {
  if (event.target.closest("[data-drawer-close]")) {
    closeDrawer();
    return;
  }
  const tabButton = event.target.closest("[data-drawer-tab]");
  if (tabButton) {
    switchDrawerTab(tabButton.dataset.drawerTab);
    return;
  }
  const target = event.target.closest("[data-action]");
  if (!target || !state.drawer) return;
  const action = target.dataset.action;
  if (action === "drawer-refresh") {
    void refreshSite(state.drawer.siteId, target);
  } else if (action === "drawer-test") {
    void testDrawerConfig();
  } else if (action === "tools-refresh") {
    void refreshDrawerTools();
  } else if (action === "jobs-refresh") {
    void loadJobs();
  } else if (action === "jobs-filter") {
    if (state.drawer?.jobs) {
      state.drawer.jobs.filter = target.dataset.filter || "all";
      const panel = $("#jobs-panel");
      if (panel) panel.innerHTML = jobsPanelHtml();
    }
  } else if (action === "job-view") {
    void viewJob(target.dataset.jobId);
  } else if (action === "job-cancel") {
    void cancelJob(target.dataset.jobId);
  } else if (action === "file-up") {
    const site = siteById(state.drawer.siteId);
    const currentPath = state.drawer.files?.path || site?.workspace || "/";
    if (!site) return;
    const parent = parentPosix(currentPath);
    if (!isUnderWorkspace(parent, site.workspace) || parent === currentPath) {
      showToast("已到工作区根目录");
      return;
    }
    void loadFiles(parent);
  } else if (action === "file-workspace") {
    const site = siteById(state.drawer.siteId);
    if (site) void loadFiles(site.workspace);
  } else if (action === "file-open") {
    const path = target.dataset.path;
    if (target.dataset.dir === "1") {
      void loadFiles(path);
    } else {
      void loadFile(path);
    }
  }
}

function onDrawerSubmit(event) {
  if (event.target.id === "drawer-command-form") {
    event.preventDefault();
    const button = event.target.querySelector('button[type="submit"]');
    void submitCommand(button);
  } else if (event.target.id === "drawer-config-form") {
    event.preventDefault();
    void saveDrawerConfig();
  } else if (event.target.id === "drawer-files-form") {
    event.preventDefault();
    const path = $("#drawer-files-path")?.value.trim() || "";
    if (!path) {
      showToast("请输入要浏览的路径", "error");
      return;
    }
    void loadFiles(path);
  } else if (event.target.id === "drawer-tool-form") {
    event.preventDefault();
    const button = event.target.querySelector('button[type="submit"]');
    void submitRawTool(button);
  }
}

function onDrawerChange(event) {
  if (event.target.id === "drawer-tool-select" && state.drawer) {
    const site = siteById(state.drawer.siteId);
    if (!site) return;
    state.drawer.selectedTool = event.target.value;
    const argsEl = $("#drawer-tool-args");
    if (argsEl) argsEl.value = JSON.stringify(defaultArgsFor(event.target.value, site), null, 2);
  }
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

function scheduleSseReconnect() {
  if (!state.adminToken || state.sseReconnectTimer) return;
  state.sseReconnectTimer = setTimeout(() => {
    state.sseReconnectTimer = null;
    if (state.adminToken) void connectSse();
  }, 2000);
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
      // 忽略畸形帧
    }
  }
}

async function connectSse() {
  if (!state.adminToken) return;
  if (state.sseAbort) {
    state.sseAbort.abort();
    state.sseAbort = null;
  }
  const controller = new AbortController();
  state.sseAbort = controller;
  setLiveState("connecting");
  try {
    const response = await fetch("/api/sse", {
      headers: { Authorization: `Bearer ${state.adminToken}` },
      credentials: "omit",
      cache: "no-store",
      signal: controller.signal,
    });
    if (response.status === 401) {
      if (state.sseAbort === controller) state.sseAbort = null;
      handleUnauthorized();
      return;
    }
    if (!response.ok || !response.body) {
      throw new Error(`SSE HTTP ${response.status}`);
    }
    if (state.sseAbort !== controller) return;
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
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        handleSseBlock(block);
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

function bindEvents() {
  mainNav.addEventListener("click", onViewClick);
  viewEl.addEventListener("click", onViewClick);
  viewEl.addEventListener("submit", onViewSubmit);
  viewEl.addEventListener("change", onViewChange);
  viewEl.addEventListener("input", onViewInput);
  drawerLayer.addEventListener("click", onDrawerClick);
  drawerBody.addEventListener("submit", onDrawerSubmit);
  drawerBody.addEventListener("change", onDrawerChange);
  refreshBtn.addEventListener("click", () => void refreshAll());
  logoutBtn?.addEventListener("click", () => logoutSession(""));
  modalBackdrop.addEventListener("click", () => closeModal(false));
  modalActions.addEventListener("click", (event) => {
    const taskAction = event.target.closest("[data-task-action]");
    if (taskAction) {
      handleTaskModalAction(taskAction.dataset.taskAction);
      return;
    }
    const button = event.target.closest("[data-modal]");
    if (!button) return;
    if (modalLayer.dataset.kind === "add-node" && button.dataset.modal === "ok") {
      const payload = readAddNodeForm();
      if (!payload) return;
      closeModal(payload);
      return;
    }
    closeModal(button.dataset.modal === "ok");
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!modalLayer.hidden) closeModal(false);
    else if (state.drawer) closeDrawer();
  });
}

async function init() {
  bindEvents();
  renderLoginView("");
}

void init();
