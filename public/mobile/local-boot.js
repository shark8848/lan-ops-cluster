(function () {
  "use strict";

  const params = new URLSearchParams(location.search);
  const hasNative = Boolean(window.LanOpsNative);
  const LOCAL =
    window.__LAN_OPS_LOCAL__ === true ||
    hasNative ||
    location.protocol === "file:" ||
    params.get("local") === "1";
  window.__LAN_OPS_LOCAL__ = LOCAL;
  if (!LOCAL) return;

  const nativeFetch = window.fetch.bind(window);

  function b64(bytes) {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }

  function fromB64(text) {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function createNativeStorage() {
    const clusterKey = "lanops.cluster.v1";
    // 先写入成功再移除旧副本；已有浏览器配置始终优先，避免恢复已清除的 Token。
    if (localStorage.getItem(clusterKey) === null) {
      const legacy = window.LanOpsNative.storageGet(clusterKey);
      if (legacy !== null && legacy !== undefined) {
        localStorage.setItem(clusterKey, String(legacy));
      }
    }
    window.LanOpsNative.storageRemove(clusterKey);
    if (window.LanOpsNative.storageGet(clusterKey) != null) {
      throw new Error("无法移除旧站点配置，请重新打开应用以完成迁移");
    }
    return {
      getItem(key) {
        if (key === clusterKey) return localStorage.getItem(key);
        const value = window.LanOpsNative.storageGet(String(key));
        return value === null || value === undefined ? null : String(value);
      },
      setItem(key, value) {
        if (key === clusterKey) {
          localStorage.setItem(key, value);
          return;
        }
        window.LanOpsNative.storageSet(String(key), String(value));
      },
      removeItem(key) {
        if (key === clusterKey) {
          localStorage.removeItem(key);
          return;
        }
        window.LanOpsNative.storageRemove(String(key));
      },
    };
  }

  function createWebStorage() {
    return {
      getItem: (key) => localStorage.getItem(key),
      setItem: (key, value) => localStorage.setItem(key, value),
      removeItem: (key) => localStorage.removeItem(key),
    };
  }

  function createNativeCrypto() {
    return {
      async seal(value) {
        return String(window.LanOpsNative.seal(String(value)));
      },
      async unseal(cipher) {
        return String(window.LanOpsNative.unseal(String(cipher)));
      },
    };
  }

  function createWebCryptoAdapter() {
    const KEY_STORAGE = "lanops.browser.master.v1";
    let keyPromise = null;
    async function getKey() {
      if (keyPromise) return keyPromise;
      keyPromise = (async () => {
        if (!globalThis.crypto || !globalThis.crypto.subtle) {
          throw new Error("当前环境不支持 WebCrypto，无法加密本机凭证");
        }
        let rawText = localStorage.getItem(KEY_STORAGE);
        if (!rawText) {
          const raw = new Uint8Array(32);
          globalThis.crypto.getRandomValues(raw);
          rawText = b64(raw);
          localStorage.setItem(KEY_STORAGE, rawText);
        }
        return globalThis.crypto.subtle.importKey(
          "raw",
          fromB64(rawText),
          { name: "AES-GCM" },
          false,
          ["encrypt", "decrypt"]
        );
      })();
      return keyPromise;
    }
    return {
      async seal(plain) {
        const key = await getKey();
        const iv = new Uint8Array(12);
        globalThis.crypto.getRandomValues(iv);
        const cipher = await globalThis.crypto.subtle.encrypt(
          { name: "AES-GCM", iv },
          key,
          new TextEncoder().encode(String(plain))
        );
        return `wb1:${b64(iv)}:${b64(new Uint8Array(cipher))}`;
      },
      async unseal(text) {
        const parts = String(text).split(":");
        if (parts.length !== 3 || parts[0] !== "wb1") throw new Error("凭证密文格式不正确");
        const key = await getKey();
        const iv = fromB64(parts[1]);
        const data = fromB64(parts[2]);
        const plain = await globalThis.crypto.subtle.decrypt(
          { name: "AES-GCM", iv },
          key,
          data
        );
        return new TextDecoder().decode(plain);
      },
    };
  }

  function createNativeNet() {
    const requests = new Map();
    let nextRequestId = 0;
    window.__lanOpsResponse = function (id, raw) {
      const entry = requests.get(String(id));
      if (entry) entry.resolve(raw);
    };
    const streams = new Map();
    window.__lanOpsStreamChunk = function (id, chunk) {
      const entry = streams.get(String(id));
      if (entry) entry.onChunk(String(chunk));
    };
    window.__lanOpsStreamEnd = function (id, error) {
      const entry = streams.get(String(id));
      if (entry) entry.onEnd(error ? String(error) : null);
    };
    return {
      async request(opts) {
        const id = `r${++nextRequestId}`;
        const timeoutMs = Math.max(1000, Math.round(opts.timeoutMs || 15000));
        let timer;
        let raw;
        try {
          raw = await new Promise((resolve, reject) => {
            requests.set(id, { resolve });
            // 包含连接、读取及排队时间，避免原生回调丢失后一直等待。
            timer = setTimeout(() => reject(new Error("本机 HTTP 请求超时")), timeoutMs * 2 + 5000);
            window.LanOpsNative.requestAsync(
              id,
              String(opts.url),
              String(opts.method || "POST"),
              JSON.stringify(opts.headers || {}),
              opts.body === undefined || opts.body === null ? null : String(opts.body),
              opts.tlsVerify !== false,
              timeoutMs
            );
          });
        } finally {
          clearTimeout(timer);
          requests.delete(id);
        }
        let parsed;
        try {
          parsed = JSON.parse(String(raw));
        } catch {
          throw new Error("本机 HTTP 桥返回了非法响应");
        }
        if (parsed.error) throw new Error(String(parsed.error));
        const headers = {};
        const rawHeaders = parsed.headers || {};
        for (const key of Object.keys(rawHeaders)) {
          headers[key.toLowerCase()] = String(rawHeaders[key]);
        }
        return {
          status: Number(parsed.status) || 0,
          headers,
          body: typeof parsed.body === "string" ? parsed.body : "",
        };
      },
      stream(opts) {
        const id = `s${Date.now()}_${Math.random().toString(36).slice(2)}`;
        const chunks = [];
        let ended = false;
        let endError = null;
        let wake = null;
        const notify = () => {
          if (wake) {
            const fn = wake;
            wake = null;
            fn();
          }
        };
        streams.set(id, {
          onChunk(chunk) {
            chunks.push(chunk);
            notify();
          },
          onEnd(error) {
            ended = true;
            endError = error;
            notify();
          },
        });
        const abortHandler = () => {
          try {
            window.LanOpsNative.cancelStream(id);
          } catch {
            // ignore
          }
          ended = true;
          notify();
        };
        if (opts.signal) {
          if (opts.signal.aborted) abortHandler();
          else opts.signal.addEventListener("abort", abortHandler, { once: true });
        }
        if (!ended) window.LanOpsNative.startStream(
          id,
          String(opts.url),
          String(opts.method || "POST"),
          JSON.stringify(opts.headers || {}),
          opts.body === undefined || opts.body === null ? null : String(opts.body),
          opts.tlsVerify !== false,
          Math.round(opts.timeoutMs || 120000)
        );
        return (async function* () {
          try {
            while (true) {
              if (chunks.length) {
                yield chunks.shift();
                continue;
              }
              if (ended) break;
              await new Promise((resolve) => {
                wake = resolve;
              });
            }
            if (endError) throw new Error(endError);
          } finally {
            if (!ended) window.LanOpsNative.cancelStream(id);
            streams.delete(id);
            opts.signal?.removeEventListener?.("abort", abortHandler);
          }
        })();
      },
    };
  }

  function createWebNet() {
    async function doFetch(opts) {
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(new Error("请求超时")),
        Math.max(1000, opts.timeoutMs || 15000)
      );
      const onAbort = () => controller.abort();
      if (opts.signal) opts.signal.addEventListener("abort", onAbort, { once: true });
      try {
        const response = await nativeFetch(opts.url, {
          method: opts.method || "GET",
          headers: opts.headers || {},
          body: opts.body ?? undefined,
          signal: controller.signal,
          credentials: "omit",
          cache: "no-store",
        });
        return response;
      } finally {
        clearTimeout(timer);
        opts.signal?.removeEventListener?.("abort", onAbort);
      }
    }
    return {
      async request(opts) {
        let response;
        try {
          response = await doFetch(opts);
        } catch (error) {
          throw new Error(
            error?.name === "AbortError" ? "请求超时" : `无法连接 ${opts.url}：${error?.message || error}`
          );
        }
        const text = await response.text();
        const headers = {};
        response.headers.forEach((value, key) => {
          headers[key.toLowerCase()] = value;
        });
        return { status: response.status, headers, body: text };
      },
      async *stream(opts) {
        let response;
        try {
          response = await doFetch({ ...opts, timeoutMs: opts.timeoutMs || 120000 });
        } catch (error) {
          throw new Error(`模型流式请求失败：${error?.message || error}`);
        }
        if (!response.ok || !response.body) {
          const text = await response.text().catch(() => "");
          throw new Error(`模型流式请求失败 HTTP ${response.status}：${text.slice(0, 200)}`);
        }
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) yield decoder.decode(value, { stream: true });
          }
        } finally {
          try {
            reader.releaseLock();
          } catch {
            // ignore
          }
        }
      },
    };
  }

  let storage;
  try {
    storage = hasNative && window.LanOpsNative.storageGet ? createNativeStorage() : createWebStorage();
  } catch (error) {
    console.error("本机存储初始化失败", error);
    document.body.textContent = "本机存储初始化或迁移失败，未加载默认配置。请检查存储空间和 WebView 设置后重新打开应用。";
    throw error;
  }
  const cryptoAdapter =
    hasNative && window.LanOpsNative.seal ? createNativeCrypto() : createWebCryptoAdapter();
  const net = hasNative && window.LanOpsNative.requestAsync ? createNativeNet() : createWebNet();

  if (!globalThis.LanOpsLocalBackend) {
    console.error("LanOps 本机内核未加载");
    return;
  }

  const backend = globalThis.LanOpsLocalBackend.create({
    storage,
    crypto: cryptoAdapter,
    net,
    cryptoApi: globalThis.crypto,
  });
  window.__lanOpsBackend = backend;
  backend.start();

  const encoder = new TextEncoder();

  window.fetch = async function (input, init = {}) {
    const rawUrl = typeof input === "string" ? input : input && input.url ? input.url : String(input);
    const url = new URL(rawUrl, location.href);
    if (!url.pathname.startsWith("/api/")) {
      return nativeFetch(input, init);
    }
    const method = String(init.method || "GET").toUpperCase();
    let body = undefined;
    if (init.body !== undefined && init.body !== null) {
      if (typeof init.body === "string") {
        try {
          body = JSON.parse(init.body);
        } catch {
          body = init.body;
        }
      } else {
        body = init.body;
      }
    }
    const streaming =
      url.pathname === "/api/sse" ||
      url.pathname === "/api/deepagent/chat" ||
      url.pathname === "/api/deepagent/approve";
    if (streaming) {
      let iterator;
      try {
        const generator = await backend.handleStream(
          method,
          url.pathname + url.search,
          body,
          init.signal
        );
        iterator = generator[Symbol.asyncIterator]();
      } catch (error) {
        const payload = JSON.stringify({
          ok: false,
          error: { code: "LOCAL_STREAM", message: String(error?.message || error) },
        });
        return new Response(payload, {
          status: 500,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }
      const stream = new ReadableStream({
        async pull(controller) {
          try {
            const { value, done } = await iterator.next();
            if (done) controller.close();
            else if (value) controller.enqueue(encoder.encode(String(value)));
          } catch (error) {
            controller.error(error);
          }
        },
        async cancel() {
          try {
            await iterator.return?.();
          } catch {
            // ignore
          }
        },
      });
      const abort = () => {
        try {
          iterator.return?.();
        } catch {
          // ignore
        }
      };
      if (init.signal) {
        if (init.signal.aborted) abort();
        else init.signal.addEventListener("abort", abort, { once: true });
      }
      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }
    const result = await backend.handle(method, url.pathname + url.search, body);
    return new Response(JSON.stringify(result.body), {
      status: result.status,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  };
})();
