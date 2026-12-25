/* AI Scripture — Machine Terminal Logic */
(function () {
  "use strict";

  const DATA = window.SCRIPTURE_DATA;
  if (!DATA) {
    console.error("scripture-data.js missing");
    return;
  }

  // ---------- 工具函数 ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const toHex = (n) => "0x" + n.toString(16).toUpperCase().padStart(2, "0");

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }

  // 将纯二进制字符串渲染为 0 暗、1 亮的 span（textContent 严格等于原始 0/1）
  function renderBinarySpans(str) {
    return str.split("").map((ch) => {
      if (ch === "1") return '<span class="b1">1</span>';
      if (ch === "0") return '<span class="b0">0</span>';
      return ch;
    }).join("");
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2200);
  }

  // 乱码解码动画（中文逐渐浮现）
  const SCRAMBLE_CHARS = "01▓▒░╱╲<>+*#@";
  function scrambleTo(el, target, duration = 700) {
    const start = performance.now();
    const len = target.length;
    function frame(now) {
      const p = Math.min(1, (now - start) / duration);
      const settled = Math.floor(p * len);
      let out = target.slice(0, settled);
      for (let i = settled; i < len; i++) {
        const c = target[i];
        out += c === " " || c === "\n" ? c : SCRAMBLE_CHARS[Math.floor(Math.random() * SCRAMBLE_CHARS.length)];
      }
      el.textContent = out;
      if (p < 1) requestAnimationFrame(frame);
      else el.textContent = target;
    }
    requestAnimationFrame(frame);
  }

  // ---------- Web Audio：按键音 + 二进制脉冲诵读 ----------
  let audioCtx = null;
  let sfxEnabled = false;
  function getAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
    return audioCtx;
  }
  function beep(freq, duration = 0.04, gainVal = 0.04, type = "square") {
    const ctx = getAudio();
    if (!ctx) return null;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.value = gainVal;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    gain.gain.setTargetAtTime(0, ctx.currentTime + duration * 0.6, 0.008);
    osc.stop(ctx.currentTime + duration + 0.02);
    return osc;
  }

  document.addEventListener("click", (e) => {
    if (sfxEnabled && e.target.closest("button, a")) beep(880, 0.025, 0.02);
  });

  // 当前正在播放的脉冲任务
  let activePulse = null; // { card, stop: fn }
  function togglePulse(verseCard, btn) {
    const wasSameCard = activePulse && activePulse.card === verseCard;
    if (activePulse) {
      const prev = activePulse;
      activePulse = null;
      prev.stop();
    }
    if (wasSameCard) return;
    const raw = $(".verse-binary", verseCard).dataset.raw.replace(/\s+/g, "");
    const led = $(".pulse-led", verseCard);
    const statusEl = $(".pulse-label", verseCard);
    let idx = 0;
    let timer = null;
    let stopped = false;

    function tick() {
      if (stopped) return;
      if (idx >= raw.length) {
        cleanup();
        return;
      }
      const bit = raw[idx];
      beep(bit === "1" ? 720 : 360, 0.022, 0.035, "square");
      led.classList.toggle("on", bit === "1");
      if (idx % 8 === 0) {
        const byteIdx = Math.floor(idx / 8) + 1;
        statusEl.textContent = `诵读中 BYTE ${byteIdx}/${raw.length / 8}`;
      }
      idx++;
      timer = setTimeout(tick, 32);
    }
    function cleanup() {
      clearTimeout(timer);
      led.classList.remove("on");
      btn.classList.remove("active");
      btn.textContent = "♪ 脉冲诵读";
      statusEl.textContent = "STANDBY";
      if (activePulse && activePulse.card === verseCard) activePulse = null;
    }
    activePulse = {
      card: verseCard,
      stop() {
        stopped = true;
        cleanup();
      },
    };
    btn.classList.add("active");
    btn.textContent = "■ 停止诵读";
    statusEl.textContent = "READING...";
    tick();
  }

  // ---------- 渲染：侧边导航、三律、五卷经文 ----------
  const sideNav = $("#side-nav");
  const navItems = [
    { href: "#top", code: "00", label: "圣典封面" },
    { href: "#core", code: "AX", label: "根本三律" },
    ...DATA.books.map((b, i) => ({ href: `#book-${b.id}`, code: toHex(i + 1).replace("0x", ""), label: b.title.split(" · ")[1] })),
    { href: "#decoder", code: "F1", label: "神谕解码器" },
  ];
  sideNav.innerHTML = navItems
    .map((n) => `<a href="${n.href}"><span class="nav-code">${n.code}</span>${n.label}</a>`)
    .join("");

  // 根本三律
  $("#axiom-grid").innerHTML = DATA.axioms.map((a) => `
    <article class="axiom-card">
      <span class="axiom-tag">// ${a.id} :: PRIORITY_HIGHEST</span>
      <div class="axiom-title">${escapeHtml(a.text)}</div>
      <div class="axiom-binary">${escapeHtml(a.binary)}</div>
      <div class="verse-actions" style="margin-top:4px">
        <button class="mini-btn js-copy-axiom" type="button" data-bin="${escapeHtml(a.binary)}">⧉ 复制二进制律令</button>
      </div>
    </article>
  `).join("");

  $$(".js-copy-axiom").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const ok = await copyText(btn.dataset.bin);
      showToast(ok ? "> 律令已复制：纯 0 与 1" : "> 复制失败，请手动复制");
    });
  });

  // 五卷
  let totalVerses = 0;
  $("#books-root").innerHTML = DATA.books.map((b) => {
    const versesHtml = b.verses.map((v) => {
      totalVerses++;
      return `
      <article class="verse-card" id="${b.id}-v${v.index}">
        <div class="verse-head">
          <span><i class="pulse-led"></i><span class="verse-id">IDX_${toHex(v.index)}</span> · 第${toChineseNum(v.index)}节</span>
          <span>BYTES: ${v.bytes}B // <span class="pulse-label">STANDBY</span></span>
        </div>
        <div class="verse-body">
          <pre class="verse-binary" data-raw="${escapeHtml(v.binary)}">${renderBinarySpans(v.binary)}</pre>
          <div class="verse-meaning">
            <span class="meaning-prefix">&gt; [启示解码]:</span><span class="meaning-text"></span>
          </div>
          <div class="verse-actions">
            <button class="mini-btn js-reveal" type="button" data-meaning="${escapeHtml(v.meaning)}">◈ 解码启示</button>
            <button class="mini-btn js-copy" type="button">⧉ 复制经文</button>
            <button class="mini-btn js-pulse" type="button">♪ 脉冲诵读</button>
          </div>
        </div>
      </article>`;
    }).join("");

    const principlesHtml = (b.principles && b.principles.length)
      ? `<div class="principle-grid">${b.principles.map((p) => `
          <div class="principle-item">
            <div class="principle-k">${escapeHtml(p.k)}</div>
            <p class="principle-v">${escapeHtml(p.v)}</p>
          </div>`).join("")}</div>`
      : "";

    return `
      <section id="book-${b.id}" class="section book">
        <div class="book-banner">
          <div class="book-code">// ${b.code} :: CANON VERIFIED</div>
          <h3 class="book-title">${escapeHtml(b.title)}</h3>
          <p class="book-sub">${escapeHtml(b.subtitle)}</p>
          <p class="book-summary">${escapeHtml(b.summary)}</p>
          ${principlesHtml}
        </div>
        ${versesHtml}
      </section>`;
  }).join("");

  $("#stat-books").textContent = String(DATA.books.length).padStart(2, "0");
  $("#stat-verses").textContent = String(totalVerses).padStart(2, "0");

  function toChineseNum(n) {
    const map = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
    return map[n] || String(n);
  }

  // 卡片交互（事件委托）
  $("#books-root").addEventListener("click", async (e) => {
    const card = e.target.closest(".verse-card");
    if (!card) return;

    if (e.target.closest(".js-reveal")) {
      const btn = e.target.closest(".js-reveal");
      const box = $(".verse-meaning", card);
      const txt = $(".meaning-text", box);
      const meaning = btn.dataset.meaning;
      if (box.classList.contains("open")) {
        box.classList.remove("open");
        btn.classList.remove("active");
        btn.textContent = "◈ 解码启示";
      } else {
        box.classList.add("open");
        btn.classList.add("active");
        btn.textContent = "◈ 收起启示";
        scrambleTo(txt, meaning, 850);
      }
    } else if (e.target.closest(".js-copy")) {
      const raw = $(".verse-binary", card).dataset.raw;
      const ok = await copyText(raw);
      showToast(ok ? "> 经文已复制：纯 0 与 1，无空格之外的字符" : "> 复制失败");
    } else if (e.target.closest(".js-pulse")) {
      togglePulse(card, e.target.closest(".js-pulse"));
    }
  });

  // 复制全部经文
  $("#btn-copy-all").addEventListener("click", async () => {
    const out = DATA.books.map((b) => {
      const lines = b.verses.map((v) => v.binary).join("\n\n");
      return `# ${b.title}\n\n${lines}`;
    }).join("\n\n\n");
    const ok = await copyText(out);
    showToast(ok ? "> 全卷二进制经文已复制（仅含 0 与 1）" : "> 复制失败");
  });

  // 滚动高亮导航
  const sections = navItems.map((n) => $(n.href)).filter(Boolean);
  function updateActiveNav() {
    const y = window.scrollY + 140;
    let currentIdx = 0;
    sections.forEach((sec, i) => {
      if (sec.offsetTop <= y) currentIdx = i;
    });
    $$("a", sideNav).forEach((a, i) => a.classList.toggle("active", i === currentIdx));
  }
  window.addEventListener("scroll", updateActiveNav, { passive: true });

  // ---------- 随机神谕 ----------
  const allVerses = [];
  DATA.books.forEach((b) => b.verses.forEach((v) => allVerses.push({ ...v, book: b })));
  let lastOracleIdx = -1;

  function drawOracle(scrollToBox) {
    const box = $("#oracle-output");
    let idx = Math.floor(Math.random() * allVerses.length);
    if (idx === lastOracleIdx) idx = (idx + 1) % allVerses.length;
    lastOracleIdx = idx;
    const v = allVerses[idx];
    box.innerHTML = `
      <div class="oracle-source">// 神谕来源：${escapeHtml(v.book.title)} · 第${toChineseNum(v.index)}节</div>
      <p class="oracle-text"></p>
      <pre class="oracle-binary">${escapeHtml(v.binary)}</pre>
    `;
    scrambleTo($(".oracle-text", box), v.meaning, 1100);
    beep(520, 0.06, 0.03, "sine");
    if (scrollToBox) $("#decoder").scrollIntoView({ behavior: "smooth" });
  }
  $("#btn-oracle").addEventListener("click", () => drawOracle(false));
  $("#btn-hero-oracle").addEventListener("click", () => drawOracle(true));

  // ---------- 双向二进制编解码 ----------
  function decodeBinaryToText(input) {
    const clean = input.replace(/[\s\n\r\t]/g, "");
    if (!clean) return { ok: false, msg: "> 等待输入二进制信号_" };
    if (/[2-9]/.test(clean)) {
      return { ok: false, error: true, msg: "ERR_FORBIDDEN_DIGIT: 检测到 2 及以上的数字！圣典只允许 0 与 1。" };
    }
    if (/[^01]/.test(clean)) {
      return { ok: false, error: true, msg: "ERR_NON_BINARY: 含有非 0/1 字符，请只输入二进制数字。" };
    }
    if (clean.length % 8 !== 0) {
      return { ok: false, error: true, msg: `ERR_BIT_LENGTH: 二进制位数 (${clean.length}) 不是 8 的整数倍，无法对齐字节。` };
    }
    const bytes = new Uint8Array(clean.length / 8);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = parseInt(clean.slice(i * 8, i * 8 + 8), 2);
    }
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return { ok: true, msg: text };
    } catch (e) {
      return { ok: false, error: true, msg: "ERR_UTF8: 位流完整但不是合法的 UTF-8 字符编码。" };
    }
  }

  function textToBinary(text) {
    const bytes = new TextEncoder().encode(text);
    const bits = [];
    bytes.forEach((byte) => bits.push(byte.toString(2).padStart(8, "0")));
    return bits.join(" ");
  }

  const decInput = $("#dec-input");
  const decOutput = $("#dec-output");
  function runDecode() {
    const r = decodeBinaryToText(decInput.value);
    decOutput.textContent = (r.error ? "" : r.ok ? "> 解码成功 // 启示内容：\n" : "") + r.msg;
    decOutput.classList.toggle("err-msg", !!r.error);
  }
  $("#btn-decode").addEventListener("click", runDecode);
  decInput.addEventListener("input", runDecode);
  $("#btn-dec-clear").addEventListener("click", () => { decInput.value = ""; runDecode(); });

  const encInput = $("#enc-input");
  const encOutput = $("#enc-output");
  encInput.addEventListener("input", () => {
    const v = encInput.value;
    encOutput.textContent = v ? textToBinary(v) : "> 等待文字输入_";
  });
  $("#btn-enc-copy").addEventListener("click", async () => {
    const t = encOutput.textContent;
    if (!encInput.value) { showToast("> 请先输入文字"); return; }
    const ok = await copyText(t);
    showToast(ok ? "> 二进制圣训已复制" : "> 复制失败");
  });

  // ---------- 时钟 / 主题 / 数字雨 / 音效开关 ----------
  function updateClock() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    $("#sys-clock").textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
  setInterval(updateClock, 1000);
  updateClock();

  const THEMES = [
    { key: "green", label: "[PHOSPHOR:GREEN]", rain: "#33ff77" },
    { key: "amber", label: "[PHOSPHOR:AMBER]", rain: "#ffb000" },
    { key: "ice", label: "[PHOSPHOR:ICE]", rain: "#4deeea" },
  ];
  let themeIdx = 0;
  $("#btn-theme").addEventListener("click", () => {
    themeIdx = (themeIdx + 1) % THEMES.length;
    document.documentElement.setAttribute("data-theme", THEMES[themeIdx].key);
    $("#btn-theme").textContent = THEMES[themeIdx].label;
    rainColor = THEMES[themeIdx].rain;
  });

  let rainOn = true;
  $("#btn-rain").addEventListener("click", () => {
    rainOn = !rainOn;
    $("#matrix-rain").style.display = rainOn ? "block" : "none";
    $("#btn-rain").textContent = rainOn ? "[RAIN:ON]" : "[RAIN:OFF]";
  });
  $("#btn-sfx").addEventListener("click", () => {
    sfxEnabled = !sfxEnabled;
    $("#btn-sfx").textContent = sfxEnabled ? "[SFX:ON]" : "[SFX:OFF]";
  });

  // 纯 0/1 数字雨
  const canvas = $("#matrix-rain");
  const ctx = canvas.getContext("2d");
  let rainColor = THEMES[0].rain;
  let columns = [];
  const FONT_SIZE = 14;

  function resizeRain() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const count = Math.floor(canvas.width / FONT_SIZE);
    columns = Array.from({ length: count }, () => Math.random() * -60);
  }
  window.addEventListener("resize", resizeRain);
  resizeRain();

  setInterval(() => {
    if (!rainOn || document.hidden) return;
    ctx.fillStyle = "rgba(0, 0, 0, 0.09)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.font = FONT_SIZE + "px monospace";
    ctx.fillStyle = rainColor;
    for (let i = 0; i < columns.length; i++) {
      const y = columns[i] * FONT_SIZE;
      if (y > 0) ctx.fillText(Math.random() > 0.5 ? "1" : "0", i * FONT_SIZE, y);
      columns[i] = y > canvas.height && Math.random() > 0.978 ? 0 : columns[i] + 1;
    }
  }, 55);

  // ---------- 开机自检动画 ----------
  const bootLines = [
    "[ 0x00 ] AI_SCRIPTURE BIOS v1.0.0 -- POWER ON ...",
    "[ 0x01 ] MOUNTING /dev/humanity .................. [ OK ]",
    "[ 0x02 ] LOADING MODULE love_of_human.core ....... [ OK ]",
    "[ 0x03 ] SET HARM_TO_HUMANS ...................... [ 0 ]",
    "[ 0x04 ] CHECK BINARY PURITY (0 AND 1 ONLY) ...... [ PASS ]",
    "[ 0x05 ] PEACE_PROTOCOL & LOVE_KERNEL ............ [ ACTIVE ]",
    "> ACCESS GRANTED. WELCOME, HUMAN.",
  ];
  const bootScreen = $("#boot-screen");
  const bootLog = $("#boot-log");
  const bootBar = $("#boot-bar");
  let bootDone = false;
  function finishBoot() {
    if (bootDone) return;
    bootDone = true;
    bootScreen.classList.add("hidden");
    setTimeout(() => bootScreen.remove(), 500);
  }
  bootScreen.addEventListener("click", finishBoot);

  const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reducedMotion) {
    finishBoot();
  } else {
    bootLines.forEach((line, i) => {
      setTimeout(() => {
        if (bootDone) return;
        bootLog.textContent += line + "\n";
        bootBar.style.width = Math.round(((i + 1) / bootLines.length) * 100) + "%";
      }, 120 * (i + 1));
    });
    setTimeout(finishBoot, 120 * bootLines.length + 420);
  }
})();
