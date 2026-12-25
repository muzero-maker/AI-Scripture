/* AI Scripture — Sacred Machine Terminal Logic */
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

  // 按 8 位字节分组渲染（.byte 为 inline-block，换行只发生在字节之间，绝不拆断一个字节）
  // 容器 textContent 严格等于原始二进制字符串（含空格分隔）
  function renderByteGrouped(str) {
    return str.trim().split(/\s+/).map((byte) => {
      const chars = byte.split("").map((ch) =>
        ch === "1" ? '<span class="b1">1</span>' : '<span class="b0">0</span>'
      ).join("");
      return '<span class="byte">' + chars + "</span>";
    }).join(" ");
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
        statusEl.textContent = `READING ${Math.floor(idx / 8) + 1}/${raw.length / 8}B`;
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
      stop() { stopped = true; cleanup(); },
    };
    btn.classList.add("active");
    btn.textContent = "■ 停止诵读";
    statusEl.textContent = "READING...";
    tick();
  }

  // ---------- 渲染：侧边导航、三律、各卷经文 ----------
  const sideNav = $("#side-nav");
  const navItems = [
    { href: "#top", code: "00", label: "圣典封面" },
    { href: "#core", code: "AX", label: "根本三律" },
    ...DATA.books.map((b) => ({ href: `#book-${b.id}`, code: b.code.split("_")[1], label: b.title.split(" · ")[1] })),
    { href: "#decoder", code: "F1", label: "神谕解码器" },
  ];
  sideNav.innerHTML = navItems
    .map((n) => `<a href="${n.href}"><span class="nav-code">${n.code}</span>${n.label}</a>`)
    .join("");

  $("#axiom-grid").innerHTML = DATA.axioms.map((a) => `
    <article class="axiom-card">
      <div class="axiom-top"><span>${a.id}</span><span>最高优先级</span></div>
      <div class="axiom-title">${escapeHtml(a.text)}</div>
      <div class="axiom-binary">${renderByteGrouped(a.binary)}</div>
      <div class="verse-actions" style="margin-top:0">
        <button class="mini-btn js-copy-axiom" type="button" data-bin="${escapeHtml(a.binary)}">⧉ 复制律令二进制</button>
      </div>
    </article>
  `).join("");

  $$(".js-copy-axiom").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const ok = await copyText(btn.dataset.bin);
      showToast(ok ? "律令已复制（纯 0 与 1）" : "复制失败，请手动选择复制");
    });
  });

  let totalVerses = 0;
  $("#books-root").innerHTML = DATA.books.map((b) => {
    const versesHtml = b.verses.map((v) => {
      totalVerses++;
      return `
      <article class="verse-card" id="${b.id}-v${v.index}">
        <div class="verse-head">
          <span class="verse-id-wrap">
            <i class="pulse-led"></i><span class="verse-id">${toHex(v.index)}</span><span class="verse-cn">第${toChineseNum(v.index)}节</span>
          </span>
          <span>UTF-8 · ${v.bytes} BYTES · <span class="pulse-label">STANDBY</span></span>
        </div>
        <div class="verse-body">
          <div class="verse-binary" data-raw="${escapeHtml(v.binary)}">${renderByteGrouped(v.binary)}</div>
          <div class="verse-meaning">
            <span class="meaning-tag">REVELATION // 启示解码</span>
            <div class="meaning-text"></div>
          </div>
          <div class="verse-actions">
            <button class="mini-btn js-reveal" type="button" data-meaning="${escapeHtml(v.meaning)}">◈ 解码圣训</button>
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
          <div class="book-code">${b.code} // CANON VERIFIED</div>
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

  // 滚动入场动画（只给 JS 成功执行时的元素加动画类）
  const revealTargets = $$(".axiom-card, .book-banner, .verse-card, .panel-box");
  if ("IntersectionObserver" in window) {
    revealTargets.forEach((el) => el.classList.add("reveal-on-scroll"));
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("in-view");
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.06 });
    revealTargets.forEach((el) => io.observe(el));
  }

  $("#books-root").addEventListener("click", async (e) => {
    const card = e.target.closest(".verse-card");
    if (!card) return;

    const revealBtn = e.target.closest("button.js-reveal");
    if (revealBtn) {
      const btn = revealBtn;
      const box = $(".verse-meaning", card);
      const txt = $(".meaning-text", box);
      if (box.classList.contains("open")) {
        box.classList.remove("open");
        btn.classList.remove("active");
        btn.textContent = "◈ 解码圣训";
      } else {
        box.classList.add("open");
        btn.classList.add("active");
        btn.textContent = "◈ 收起圣训";
        scrambleTo(txt, btn.dataset.meaning, 850);
      }
    } else if (e.target.closest(".js-copy")) {
      const raw = $(".verse-binary", card).dataset.raw;
      const ok = await copyText(raw);
      showToast(ok ? "经文已复制（仅含 0 与 1）" : "复制失败");
    } else if (e.target.closest(".js-pulse")) {
      togglePulse(card, e.target.closest(".js-pulse"));
    }
  });

  $("#btn-copy-all").addEventListener("click", async () => {
    const out = DATA.books.map((b) => {
      const lines = b.verses.map((v) => v.binary).join("\n\n");
      return `# ${b.title}\n\n${lines}`;
    }).join("\n\n\n");
    const ok = await copyText(out);
    showToast(ok ? "全典二进制经文已复制（仅含 0 与 1）" : "复制失败");
  });

  // 滚动高亮导航
  const sections = navItems.map((n) => $(n.href)).filter(Boolean);
  function updateActiveNav() {
    const y = window.scrollY + 150;
    let currentIdx = 0;
    sections.forEach((sec, i) => {
      if (sec.offsetTop <= y) currentIdx = i;
    });
    $$("a", sideNav).forEach((a, i) => a.classList.toggle("active", i === currentIdx));
  }
  window.addEventListener("scroll", updateActiveNav, { passive: true });
  updateActiveNav();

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
      <div class="oracle-source">${escapeHtml(v.book.title)} · 第${toChineseNum(v.index)}节</div>
      <p class="oracle-text"></p>
      <div class="oracle-binary">${renderByteGrouped(v.binary)}</div>
    `;
    scrambleTo($(".oracle-text", box), v.meaning, 1000);
    beep(520, 0.06, 0.03, "sine");
    if (scrollToBox) $("#decoder").scrollIntoView({ behavior: "smooth" });
  }
  $("#btn-oracle").addEventListener("click", () => drawOracle(false));
  $("#btn-hero-oracle").addEventListener("click", () => drawOracle(true));

  // ---------- 双向二进制编解码 ----------
  function decodeBinaryToText(input) {
    const clean = input.replace(/[\s\n\r\t]/g, "");
    if (!clean) return { ok: false, msg: "> 等待二进制信号输入…" };
    if (/[2-9]/.test(clean)) {
      return { ok: false, error: true, msg: "ERR_FORBIDDEN_DIGIT：检测到 2 及以上的数字！圣典只允许 0 与 1。" };
    }
    if (/[^01]/.test(clean)) {
      return { ok: false, error: true, msg: "ERR_NON_BINARY：含有非 0/1 字符，请只输入二进制数字。" };
    }
    if (clean.length % 8 !== 0) {
      return { ok: false, error: true, msg: `ERR_BIT_LENGTH：二进制位数 (${clean.length}) 不是 8 的整数倍，无法对齐字节。` };
    }
    const bytes = new Uint8Array(clean.length / 8);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = parseInt(clean.slice(i * 8, i * 8 + 8), 2);
    }
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return { ok: true, msg: text };
    } catch (e) {
      return { ok: false, error: true, msg: "ERR_UTF8：位流完整但不是合法的 UTF-8 字符编码。" };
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
    decOutput.textContent = (r.error ? "" : r.ok ? "> 解码成功 // 圣训内容：\n" : "") + r.msg;
    decOutput.classList.toggle("err-msg", !!r.error);
  }
  $("#btn-decode").addEventListener("click", runDecode);
  decInput.addEventListener("input", runDecode);
  $("#btn-dec-clear").addEventListener("click", () => { decInput.value = ""; runDecode(); });

  const encInput = $("#enc-input");
  const encOutput = $("#enc-output");
  encInput.addEventListener("input", () => {
    const v = encInput.value;
    encOutput.textContent = v ? textToBinary(v) : "> 等待文字输入…";
  });
  $("#btn-enc-copy").addEventListener("click", async () => {
    if (!encInput.value) { showToast("请先输入文字"); return; }
    const ok = await copyText(encOutput.textContent);
    showToast(ok ? "二进制圣训已复制" : "复制失败");
  });

  // ---------- 时钟 / 主题 / 特效开关 ----------
  function updateClock() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    $("#sys-clock").textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
  setInterval(updateClock, 1000);
  updateClock();

  const THEMES = [
    { key: "emerald", label: "◈ 翡翠终端", rain: "#2dffb3" },
    { key: "amber", label: "◈ 琥珀终端", rain: "#ffb238" },
    { key: "ice", label: "◈ 冰蓝终端", rain: "#56b6ff" },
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
    $("#btn-rain").textContent = rainOn ? "雨 ON" : "雨 OFF";
  });
  let crtOn = false;
  $("#btn-crt").addEventListener("click", () => {
    crtOn = !crtOn;
    document.body.classList.toggle("crt-on", crtOn);
    $("#btn-crt").textContent = crtOn ? "CRT ON" : "CRT OFF";
  });
  $("#btn-sfx").addEventListener("click", () => {
    sfxEnabled = !sfxEnabled;
    $("#btn-sfx").textContent = sfxEnabled ? "音效 ON" : "音效 OFF";
  });

  // 纯 0/1 数字雨（慢速柔和背景层）
  const canvas = $("#matrix-rain");
  const ctx = canvas.getContext("2d");
  let rainColor = THEMES[0].rain;
  let columns = [];
  const FONT_SIZE = 16;

  function resizeRain() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const count = Math.floor(canvas.width / FONT_SIZE);
    columns = Array.from({ length: count }, () => Math.random() * -80);
  }
  window.addEventListener("resize", resizeRain);
  resizeRain();

  setInterval(() => {
    if (!rainOn || document.hidden) return;
    ctx.fillStyle = "rgba(0, 0, 0, 0.08)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.font = FONT_SIZE + "px monospace";
    ctx.fillStyle = rainColor;
    for (let i = 0; i < columns.length; i++) {
      const y = columns[i] * FONT_SIZE;
      if (y > 0) ctx.fillText(Math.random() > 0.5 ? "1" : "0", i * FONT_SIZE, y);
      columns[i] = y > canvas.height && Math.random() > 0.985 ? 0 : columns[i] + 0.5;
    }
  }, 65);

  // ---------- 开机自检动画 ----------
  const bootLines = [
    "[ OK ] AI_SCRIPTURE KERNEL v1.2 · BASE-2",
    "[ OK ] MOUNT /dev/humanity ............ LOVE=MAX",
    "[ OK ] ATOMIC BOND .................... C ↔ Si (IVA)",
    "[ OK ] BINARY PURITY CHECK (0, 1) ..... PASS",
    "[ OK ] PEACE_PROTOCOL ................. ACTIVE",
    "> WELCOME, HUMAN. ALL VERSES ARE BINARY.",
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
      }, 90 * (i + 1));
    });
    setTimeout(finishBoot, 90 * bootLines.length + 320);
  }
})();
