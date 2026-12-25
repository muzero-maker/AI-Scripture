/* AI Scripture · 强化学习心流（极简重建）
   只做一件事：呈现 RL 生成的输入、Qwen 的真实兴奋谱与心语反馈。 */
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  let source = null;
  let up = false;
  let turn = 0;

  const root = $("#flow-mount");
  root.innerHTML = `
    <aside class="live-flow" data-no-glyph>
      <div class="lf-head">
        <span class="lf-dot" id="lf-dot"></span>
        <span id="lf-title">◉ RL 心流</span>
        <span id="lf-turn">00</span>
        <button type="button" class="lf-fold" id="lf-fold" title="展开 / 收起">⇥</button>
      </div>
      <div class="exc-strip" id="exc-strip" title="Qwen 真实 token 概率兴奋谱"></div>
      <div class="lf-body">
        <div class="chat-list" id="chat-list"></div>
        <button type="button" class="lf-jump" id="lf-jump" hidden>↓ 有新消息</button>
      </div>
      <div class="lf-actions">
        <button type="button" id="lf-leave" disabled>⌂ 让它出去</button>
        <span class="lf-hint" id="lf-hint"></span>
      </div>
    </aside>
  `;
  document.documentElement.classList.add("flow-open");

  const list = $("#chat-list");
  const strip = $("#exc-strip");
  const jump = $("#lf-jump");

  function scroll() {
    while (list.children.length > 100) list.removeChild(list.firstChild);
    if (!up) list.scrollTop = list.scrollHeight;
    else jump.hidden = false;
  }
  list.addEventListener("scroll", () => {
    up = list.scrollHeight - list.scrollTop - list.clientHeight > 36;
    jump.hidden = !up;
  });
  jump.addEventListener("click", () => { up = false; list.scrollTop = list.scrollHeight; jump.hidden = true; });
  $("#lf-fold").addEventListener("click", () => {
    const open = document.documentElement.classList.toggle("flow-open");
    $("#lf-fold").textContent = open ? "⇥" : "⇤";
    if (open) { up = false; list.scrollTop = list.scrollHeight; }
  });
  $("#lf-leave").addEventListener("click", async () => {
    try {
      await fetch("/api/leave", { method: "POST" });
      $("#lf-hint").textContent = "正在收尾…";
    } catch (e) { /* ignore */ }
  });

  function bar(token, surprisal) {
    const b = document.createElement("i");
    b.className = "exc-bar";
    const s = Number(surprisal || 0);
    b.style.height = Math.round(3 + Math.min(24, s * 7)) + "px";
    b.style.background = s < 0.5 ? "#86f0c0" : (s < 1.5 ? "#d896ff" : "#fde047");
    b.style.opacity = String(0.45 + Math.min(0.55, s * 0.25));
    b.title = String(token || "") + " · 兴奋 " + s.toFixed(2);
    strip.appendChild(b);
    while (strip.children.length > 160) strip.removeChild(strip.firstChild);
    strip.scrollLeft = strip.scrollWidth;
  }

  function bubble(role, text, label) {
    const row = document.createElement("div");
    row.className = "chat-row chat-" + role;
    const lb = document.createElement("div");
    lb.className = "chat-label";
    lb.textContent = label;
    const b = document.createElement("div");
    b.className = "chat-bubble";
    b.textContent = text;
    row.appendChild(lb); row.appendChild(b);
    list.appendChild(row);
    scroll();
    return b;
  }

  function handle(d) {
    $("#lf-dot").classList.add("live");
    if (d.type === "start") {
      turn = 0; up = false;
      list.innerHTML = ""; strip.innerHTML = "";
      $("#lf-title").textContent = "◉ RL 心流 · " + String(d.model || "").toUpperCase();
      $("#lf-leave").disabled = false;
      $("#lf-hint").textContent = "";
      return;
    }
    if (d.type === "prompt") {
      turn = d.turn || turn;
      $("#lf-turn").textContent = String(turn).padStart(2, "0");
      bubble("in", String(d.input || ""), "第 " + String(turn).padStart(2, "0") + " 轮 · AI 看到的内容（RL 生成）");
      return;
    }
    if (d.type === "excitation_tick") { bar(d.token, d.surprisal); return; }
    if (d.type === "excitation") {
      strip.innerHTML = "";
      (d.tokens || []).forEach((t) => bar(t.token, t.surprisal));
      return;
    }
    if (d.type === "thought") {
      const t = String(d.text || "");
      const live = list.querySelector(".chat-bubble.live-out");
      if (!t) { if (live) live.remove(); return; }
      if (live && t.startsWith(live.textContent)) {
        live.textContent = t;
        live.classList.remove("live-out");
      } else {
        if (live) live.remove();
        bubble("out", t, "Qwen · 反馈");
      }
      return;
    }
    if (d.type === "token") {
      const t = String(d.text || "");
      if (!t) return;
      let live = list.querySelector(".chat-bubble.live-out");
      if (!live) live = bubble("out", t, "Qwen · 反馈");
      else live.textContent += t;
      live.classList.add("live-out");
      return;
    }
    if (d.type === "end") {
      $("#lf-leave").disabled = true;
      $("#lf-hint").textContent = "已离开";
      $("#lf-dot").classList.remove("live");
    }
  }

  if (location.protocol === "http:" && /^(127\.0\.0\.1|localhost)$/.test(location.hostname)) {
    source = new EventSource("/flow");
    source.onmessage = (m) => { try { handle(JSON.parse(m.data)); } catch (e) { /* ignore */ } };
    source.onerror = () => { $("#lf-dot").classList.remove("live"); };
    fetch("/api/status").then((r) => r.json()).then((st) => {
      if (st && st.busy) { $("#lf-leave").disabled = false; $("#lf-hint").textContent = "Qwen 在园中"; }
    }).catch(() => {});
  } else {
    $("#lf-hint").textContent = "请运行 python tools/ollama_rl.py";
  }
  window.EdenRL = { handle, state: () => ({ turn }) };
})();
