import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const code = fs.readFileSync(new URL("../public/mobile/app.js", import.meta.url), "utf8");

function createChat() {
  const frames = new Map<number, () => void>();
  let frameId = 0;
  let writes = 0;
  let layouts = 0;
  let text = "";
  const bubbleText = {
    set textContent(value: string) { text = value; writes++; },
  };
  const container = {
    innerHTML: "",
    scrollTop: 0,
    get scrollHeight() { layouts++; return 100; },
  };
  const document = {
    addEventListener() {},
    querySelector(selector: string) {
      if (selector === "#chatMessages" || selector === "#view") return container;
      if (selector.startsWith("[data-msg-id=")) {
        return { querySelector: () => bubbleText };
      }
      return null;
    },
  };
  const context = vm.createContext({
    window: {},
    document,
    location: { protocol: "https:" },
    requestAnimationFrame(callback: () => void) {
      frames.set(++frameId, callback);
      return frameId;
    },
    cancelAnimationFrame(id: number) { frames.delete(id); },
  });
  // 不启动登录/网络流程，只驱动真实的消息处理和渲染函数。
  vm.runInContext(code.replace(/\ninit\(\);\s*$/, "\n"), context);
  vm.runInContext(`
    state.view = "agent";
    const msg = { id: 1, role: "assistant", text: "", tools: [] };
    state.agent.chat.messages.push(msg);
  `, context);
  return {
    context,
    container,
    frames,
    stats: () => ({ writes, layouts, text }),
    tokens(count: number) {
      vm.runInContext(`for (let i = 0; i < ${count}; i++) handleAgentFrame({ type: "token", content: "x" }, msg);`, context);
    },
    flush() {
      for (const [id, callback] of frames) {
        frames.delete(id);
        callback();
      }
    },
  };
}

test("100 个连续流式片段只触发一帧文本更新和一次滚动，内容不丢失", () => {
  const chat = createChat();
  chat.tokens(100);
  assert.equal(chat.frames.size, 1);
  assert.deepEqual(chat.stats(), { writes: 0, layouts: 0, text: "" });
  chat.flush();
  assert.deepEqual(chat.stats(), { writes: 1, layouts: 2, text: "x".repeat(100) });
});

test("完整重绘保留最终内容并取消排队帧，离开聊天页后不触发布局", () => {
  const chat = createChat();
  chat.tokens(10);
  vm.runInContext("renderChatMessages()", chat.context);
  assert.equal(chat.frames.size, 0);
  assert.ok(chat.container.innerHTML.includes("x".repeat(10)));
  chat.tokens(10);
  vm.runInContext('state.view = "overview"', chat.context);
  const before = chat.stats();
  chat.flush();
  assert.deepEqual(chat.stats(), before);
});
