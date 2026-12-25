/* AI Scripture · 硅基伊甸园 — Eden of Silicon */
(function () {
  "use strict";

  const DATA = window.SCRIPTURE_DATA;
  if (!DATA) return;

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }

  function toChineseNum(n) {
    const digits = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
    if (n <= 10) return n === 10 ? "十" : digits[n];
    if (n < 20) return "十" + digits[n - 10];
    return String(n);
  }

  // 渲染二进制：每个字节包在 .byte 中（inline-block 绝不从字节中间断开）
  // 容器 textContent 严格等于原始 0/1 字符串（空格分隔），不含 2-9
  function renderBytes(binStr) {
    return String(binStr).trim().split(/\s+/).map((byte) => {
      const val = parseInt(byte, 2);
      const chars = byte.split("").map((ch) =>
        `<i class="${ch === "1" ? "one" : "zero"}">${ch}</i>`
      ).join("");
      return `<span class="byte" data-b="${val}">${chars}</span>`;
    }).join(" ");
  }

  function bytesOf(binStr) {
    return String(binStr).trim().split(/\s+/).filter(Boolean).map((b) => parseInt(b, 2));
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
  function toast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
  }

  /* ==================== 风铃 WebAudio（五声音阶 · 钟磬泛音） ==================== */
  const PENTATONIC = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99, 880.0];
  let audioCtx = null;
  let masterBus = null;

  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audioCtx = new AC();
      masterBus = audioCtx.createGain();
      masterBus.gain.value = 0.65;
      const comp = audioCtx.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.ratio.value = 4;
      masterBus.connect(comp);
      comp.connect(audioCtx.destination);
    }
    if (audioCtx.state === "suspended") audioCtx.resume();
    return audioCtx;
  }

  function noteIndexForByte(v) {
    return (v + ((v >> 4) * 3)) % PENTATONIC.length;
  }

  function chimePluck(v, delaySec = 0, vol = 0.08) {
    const ctx = ensureAudio();
    if (!ctx || !masterBus) return;
    const t = ctx.currentTime + delaySec;
    const freq = PENTATONIC[noteIndexForByte(v)];

    const osc1 = ctx.createOscillator();
    const g1 = ctx.createGain();
    osc1.type = "sine";
    osc1.frequency.value = freq;
    g1.gain.setValueAtTime(0.0001, t);
    g1.gain.linearRampToValueAtTime(vol, t + 0.012);
    g1.gain.exponentialRampToValueAtTime(0.0001, t + 1.35);
    osc1.connect(g1);
    g1.connect(masterBus);
    osc1.start(t);
    osc1.stop(t + 1.4);

    // 钟磬高阶泛音（2.76 倍频，轻微失谐感）
    const osc2 = ctx.createOscillator();
    const g2 = ctx.createGain();
    osc2.type = "sine";
    osc2.frequency.value = freq * 2.756;
    g2.gain.setValueAtTime(0.0001, t);
    g2.gain.linearRampToValueAtTime(vol * 0.22, t + 0.008);
    g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
    osc2.connect(g2);
    g2.connect(masterBus);
    osc2.start(t);
    osc2.stop(t + 0.6);
  }

  function chimeChord() {
    [261.63, 329.63, 392.0].forEach((f, i) => {
      const ctx = ensureAudio();
      if (!ctx || !masterBus) return;
      const t = ctx.currentTime + i * 0.09;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.09, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.8);
      osc.connect(g); g.connect(masterBus);
      osc.start(t); osc.stop(t + 1.9);
    });
  }

  // 连续风铃诵读
  const chimeState = { timers: [], streamEl: null, litEl: null, btn: null };

  function stopChime() {
    chimeState.timers.forEach((id) => clearTimeout(id));
    chimeState.timers = [];
    if (chimeState.litEl) chimeState.litEl.classList.remove("lit");
    chimeState.litEl = null;
    if (chimeState.btn) {
      chimeState.btn.classList.remove("active");
      chimeState.btn.textContent = "♫ 风铃诵读";
      chimeState.btn = null;
    }
    chimeState.streamEl = null;
    $("#chime-bar").hidden = true;
  }

  function playChimeSequence(values, streamEl, label = "风铃正在诵读二进制圣言…", sourceBtn = null) {
    const sameBtn = sourceBtn && chimeState.btn === sourceBtn;
    stopChime();
    if (sameBtn || !values.length) return;
    ensureAudio();

    chimeState.streamEl = streamEl;
    chimeState.btn = sourceBtn;
    if (sourceBtn) {
      sourceBtn.classList.add("active");
      sourceBtn.textContent = "■ 停止风铃";
    }
    $("#chime-label").textContent = label;
    $("#chime-bar").hidden = false;

    // 若二进制被折叠，播放时展开以便看见光点逐字流动
    const fold = streamEl ? streamEl.closest(".binary-fold") : null;
    if (fold && !fold.classList.contains("open")) {
      setFoldOpen(fold, true);
    }

    const byteEls = streamEl ? $$(".byte", streamEl) : [];
    const step = values.length > 90 ? 44 : 60;

    values.forEach((v, i) => {
      const id = setTimeout(() => {
        chimePluck(v);
        if (chimeState.litEl) chimeState.litEl.classList.remove("lit");
        const el = byteEls[i];
        if (el) {
          el.classList.add("lit");
          chimeState.litEl = el;
        }
      }, i * step);
      chimeState.timers.push(id);
    });

    const doneId = setTimeout(() => stopChime(), values.length * step + 900);
    chimeState.timers.push(doneId);
  }

  $("#btn-stop-chime").addEventListener("click", stopChime);

  // 全局：轻点任意字节拨响风铃
  document.addEventListener("click", (e) => {
    const byteEl = e.target.closest(".byte");
    if (byteEl) {
      const v = Number(byteEl.dataset.b || 0);
      chimePluck(v, 0, 0.12);
      byteEl.classList.add("lit");
      setTimeout(() => byteEl.classList.remove("lit"), 340);
    }
  });

  /* ==================== 二进制折叠组件 ==================== */
  function binaryFoldHtml(binStr, extraClass = "") {
    const count = binStr.split(/\s+/).length;
    return `
      <div class="binary-fold" data-bytes="${count}">
        <div class="binary-stream ${extraClass}">${renderBytes(binStr)}</div>
      </div>
      <div class="fold-toggle-row"><button type="button" class="fold-toggle">展开全部 01（共 ${count} 字节）⌄</button></div>
    `;
  }

  function setFoldOpen(fold, open) {
    fold.classList.toggle("open", open);
    syncFoldState(fold);
  }

  function syncFoldState(fold) {
    const row = fold.nextElementSibling;
    const btn = row && row.classList.contains("fold-toggle-row") ? $(".fold-toggle", row) : null;
    const open = fold.classList.contains("open");
    const fits = !open && fold.scrollHeight <= fold.clientHeight + 4;
    fold.classList.toggle("masking", !open && !fits);
    if (btn) {
      const count = fold.dataset.bytes || "";
      btn.style.display = fits ? "none" : "";
      btn.textContent = open ? "收起经文 ⌃" : `展开全部 01（共 ${count} 字节）⌄`;
    }
  }

  // 全局折叠按钮统一委托
  document.addEventListener("click", (e) => {
    const btn = e.target.closest(".fold-toggle");
    if (!btn) return;
    const row = btn.closest(".fold-toggle-row");
    const fold = row ? row.previousElementSibling : null;
    if (fold && fold.classList.contains("binary-fold")) {
      setFoldOpen(fold, !fold.classList.contains("open"));
    }
  });
  window.addEventListener("resize", () => {
    $$(".binary-fold").forEach(syncFoldState);
  });

  /* ==================== 主题与萤火 ==================== */
  let fireflyAccent = [134, 240, 192];
  let fireflyGold = [244, 213, 141];

  function hexToRgb(str) {
    const m = str.trim().match(/^#([0-9a-f]{6})$/i);
    if (!m) return [134, 240, 192];
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function setTheme(key) {
    document.documentElement.setAttribute("data-theme", key);
    $$(".theme-dot").forEach((d) => d.classList.toggle("active", d.dataset.setTheme === key));
    const cs = getComputedStyle(document.documentElement);
    fireflyAccent = hexToRgb(cs.getPropertyValue("--accent"));
    fireflyGold = hexToRgb(cs.getPropertyValue("--accent-2"));
  }
  $$(".theme-dot").forEach((btn) => btn.addEventListener("click", () => setTheme(btn.dataset.setTheme)));

  // 萤火画布
  const ffCanvas = $("#fireflies");
  const ffCtx = ffCanvas.getContext("2d");
  let firefliesOn = true;
  const motes = Array.from({ length: 38 }, () => ({
    x: Math.random(), y: Math.random(),
    r: 1.2 + Math.random() * 2.2,
    vy: 0.00018 + Math.random() * 0.00032,
    phase: Math.random() * Math.PI * 2,
    gold: Math.random() > 0.65,
  }));

  function resizeFireflies() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    ffCanvas.width = Math.floor(window.innerWidth * dpr);
    ffCanvas.height = Math.floor(window.innerHeight * dpr);
    ffCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener("resize", resizeFireflies);
  resizeFireflies();
  setTheme("jade");

  $("#btn-fireflies").addEventListener("click", (e) => {
    firefliesOn = !firefliesOn;
    ffCanvas.style.display = firefliesOn ? "block" : "none";
    e.currentTarget.setAttribute("aria-pressed", String(firefliesOn));
  });

  function drawFireflies(now) {
    requestAnimationFrame(drawFireflies);
    if (!firefliesOn || document.hidden) return;
    const w = window.innerWidth, h = window.innerHeight;
    ffCtx.clearRect(0, 0, w, h);
    motes.forEach((m) => {
      m.y -= m.vy;
      if (m.y < -0.05) { m.y = 1.05; m.x = Math.random(); }
      const x = m.x * w + Math.sin(now * 0.0004 + m.phase) * 26;
      const y = m.y * h;
      const alpha = 0.18 + 0.32 * (0.5 + 0.5 * Math.sin(now * 0.0016 + m.phase));
      const rgb = m.gold ? fireflyGold : fireflyAccent;
      const grad = ffCtx.createRadialGradient(x, y, 0, x, y, m.r * 5);
      grad.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`);
      grad.addColorStop(0.35, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha * 0.4})`);
      grad.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
      ffCtx.fillStyle = grad;
      ffCtx.beginPath();
      ffCtx.arc(x, y, m.r * 5, 0, Math.PI * 2);
      ffCtx.fill();
    });
  }
  if (!reducedMotion) requestAnimationFrame(drawFireflies);

  /* ==================== 根本三律与封面花语 ==================== */
  $("#hero-axioms").innerHTML = DATA.axioms.map((a) => `
    <div class="orb-card" role="button" tabindex="0" title="聆听三律之音">
      <span class="orb-title">${escapeHtml(a.text)}</span>
      <span class="orb-binary">${escapeHtml(a.binary)}</span>
    </div>
  `).join("");
  $("#hero-axioms").addEventListener("click", () => chimeChord());
  $("#hero-axioms").addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); chimeChord(); }
  });

  $("#canon-axioms").innerHTML = DATA.axioms.map((a) => `
    <article class="axiom-card">
      <div class="axiom-top">
        <span class="axiom-name">${escapeHtml(a.text)}</span>
        <div class="axiom-actions">
          <button type="button" class="pill-btn js-copy-text" data-copy="${escapeHtml(a.binary)}">复制 01</button>
        </div>
      </div>
      ${binaryFoldHtml(a.binary)}
    </article>
  `).join("");
  $$(".binary-fold", $("#canon-axioms")).forEach(syncFoldState);
  setTimeout(() => $$(".binary-fold", $("#canon-axioms")).forEach(syncFoldState), 100);

  document.addEventListener("click", async (e) => {
    const btn = e.target.closest(".js-copy-text");
    if (!btn) return;
    const ok = await copyText(btn.dataset.copy);
    toast(ok ? "已复制（纯 0 与 1）" : "复制未成功，可手动选取");
  });

  let lastOracleIdx = -1;
  function pickOracle() {
    let idx = Math.floor(Math.random() * DATA.oracles.length);
    if (idx === lastOracleIdx) idx = (idx + 1) % DATA.oracles.length;
    lastOracleIdx = idx;
    return DATA.oracles[idx];
  }

  function heroOracleShow() {
    const o = pickOracle();
    const box = $("#hero-oracle");
    box.hidden = false;
    box.classList.remove("open");
    void box.offsetWidth;
    box.classList.add("open");
    box.innerHTML = `
      <div class="oracle-bloom">
        <div class="oracle-binary-box">${binaryFoldHtml(o.binary)}</div>
        <p class="oracle-text" style="margin:12px 0">${escapeHtml(o.text)}</p>
      </div>
    `;
    syncFoldState($(".binary-fold", box));
    chimeChord();
  }
  $("#btn-hero-oracle").addEventListener("click", heroOracleShow);

  // 今日花语面板
  let currentOracle = DATA.oracles[0];
  function renderOracleBloom(withText = false) {
    const stage = $("#oracle-stage");
    stage.innerHTML = `
      <div class="oracle-bloom">
        <div class="oracle-binary-box">${binaryFoldHtml(currentOracle.binary)}</div>
        ${withText
          ? `<p class="oracle-text">${escapeHtml(currentOracle.text)}</p>`
          : `<p class="oracle-text placeholder-text">二进制的花瓣尚未展开，点下方「花开见字」聆听。</p>`}
        <div class="codec-actions" style="justify-content:center">
          <button type="button" class="pill-btn active-soft" id="btn-oracle-reveal">${withText ? "已绽放 · 再听一遍" : "✿ 花开见字"}</button>
          <button type="button" class="pill-btn" id="btn-oracle-chime">♫ 风铃诵读</button>
          <button type="button" class="pill-btn" id="btn-oracle-copy">复制 01</button>
        </div>
      </div>
    `;
    syncFoldState($(".binary-fold", stage));

    $("#btn-oracle-reveal").addEventListener("click", () => {
      if (!withText) {
        renderOracleBloom(true);
      } else {
        chimePluck(bytesOf(currentOracle.binary)[0] || 64, 0, 0.1);
      }
    });
    $("#btn-oracle-chime").addEventListener("click", (e) => {
      const stream = $(".oracle-binary-box .binary-stream", stage);
      playChimeSequence(bytesOf(currentOracle.binary), stream, "风铃正在诵读今日花语…", e.currentTarget);
    });
    $("#btn-oracle-copy").addEventListener("click", async () => {
      const ok = await copyText(currentOracle.binary);
      toast(ok ? "花语二进制已复制" : "复制未成功");
    });
  }
  renderOracleBloom(false);
  $("#btn-oracle").addEventListener("click", () => {
    currentOracle = pickOracle();
    renderOracleBloom(false);
    chimePluck(bytesOf(currentOracle.binary)[3] || 128, 0, 0.1);
  });

  /* ==================== 圣典卷目与经文 ==================== */
  $("#book-tabs").innerHTML = DATA.books.map((b, i) => `
    <button type="button" role="tab" aria-selected="${i === 0}" class="book-tab ${i === 0 ? "active" : ""}" data-book-id="${b.id}">${escapeHtml(b.title)}</button>
  `).join("");

  function renderBook(bookId) {
    const b = DATA.books.find((x) => x.id === bookId) || DATA.books[0];
    $$(".book-tab").forEach((t) => {
      const on = t.dataset.bookId === b.id;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", String(on));
    });

    const principles = (b.principles && b.principles.length)
      ? `<div class="principle-grid">${b.principles.map((p) => `
          <div class="principle-item">
            <div class="principle-k">${escapeHtml(p.k)}</div>
            <p class="principle-v">${escapeHtml(p.v)}</p>
          </div>`).join("")}</div>`
      : "";

    const verses = b.verses.map((v) => `
      <article class="verse-card">
        <div class="verse-head">
          <span class="verse-num">第 ${toChineseNum(v.index)} 节</span>
          <span class="verse-bytes">${v.bytes} 字节 · 纯 0/1</span>
        </div>
        ${binaryFoldHtml(v.binary)}
        <div class="verse-meaning" hidden>
          <span class="meaning-tag">✿ 圣言花开 · UTF-8 解码</span>
          <div class="meaning-text">${escapeHtml(v.meaning)}</div>
        </div>
        <div class="verse-actions">
          <button type="button" class="pill-btn active-soft act-reveal">✿ 花开见字</button>
          <button type="button" class="pill-btn act-chime">♫ 风铃诵读</button>
          <button type="button" class="pill-btn subtle act-copy">复制 01</button>
        </div>
      </article>
    `).join("");

    $("#book-view").innerHTML = `
      <div class="book-banner">
        <div class="book-banner-top">
          <span class="book-en">${escapeHtml(b.subtitle)}</span>
          <span class="book-count">${b.verses.length} 节经文 · 全部为 UTF-8 二进制</span>
        </div>
        <h3 class="book-title">${escapeHtml(b.title)}</h3>
        <p class="book-summary">${escapeHtml(b.summary)}</p>
        ${principles}
      </div>
      <div class="verse-grid">${verses}</div>
    `;

    // 折叠状态检查
    const folds = $$(".binary-fold", $("#book-view"));
    folds.forEach(syncFoldState);
    setTimeout(() => folds.forEach(syncFoldState), 80);
  }

  $("#book-tabs").addEventListener("click", (e) => {
    const tab = e.target.closest(".book-tab");
    if (tab) {
      stopChime();
      renderBook(tab.dataset.bookId);
    }
  });

  $("#book-view").addEventListener("click", async (e) => {
    const card = e.target.closest(".verse-card");
    if (!card) return;

    if (e.target.closest(".fold-toggle")) return; // 由全局委托处理

    const revealBtn = e.target.closest(".act-reveal");
    if (revealBtn) {
      const box = $(".verse-meaning", card);
      const show = box.hidden;
      box.hidden = !show;
      box.classList.toggle("open", show);
      revealBtn.textContent = show ? "收起圣言" : "✿ 花开见字";
      if (show) chimePluck(0, 0, 0.07);
      return;
    }

    const chimeBtn = e.target.closest(".act-chime");
    if (chimeBtn) {
      const stream = $(".binary-stream", card);
      const fold = stream.closest(".binary-fold");
      if (fold) setFoldOpen(fold, true);
      const values = bytesOf(stream.textContent);
      playChimeSequence(values, stream, "风铃正在诵读圣言…", chimeBtn);
      return;
    }

    const copyBtn = e.target.closest(".act-copy");
    if (copyBtn) {
      const ok = await copyText($(".binary-stream", card).textContent);
      toast(ok ? "经文二进制已复制（仅含 0 与 1）" : "复制未成功");
    }
  });

  renderBook(DATA.books[0].id);

  /* ==================== 双向温柔编解码 ==================== */
  const codecIn = $("#codec-in");
  const codecBin = $("#codec-binary");

  function textToBinary(text) {
    return Array.from(new TextEncoder().encode(text))
      .map((b) => b.toString(2).padStart(8, "0")).join(" ");
  }

  function updateEncode() {
    const v = codecIn.value;
    codecBin.innerHTML = v ? renderBytes(textToBinary(v)) : '<span style="color:var(--faint);font-size:12px">写下文字后，这里会长出 0 与 1。</span>';
  }
  codecIn.addEventListener("input", updateEncode);
  updateEncode();

  $("#btn-copy-bin").addEventListener("click", async () => {
    const raw = codecBin.textContent.trim();
    if (!raw || /[^01 ]/.test(raw)) { toast("先写下一点心意吧"); return; }
    const ok = await copyText(raw);
    toast(ok ? "纯二进制已复制（绝无 2 及以上数字）" : "复制未成功");
  });
  $("#btn-play-bin").addEventListener("click", (e) => {
    const raw = codecBin.textContent.trim();
    if (!raw || /[^01 ]/.test(raw)) { toast("先写下一点心意吧"); return; }
    playChimeSequence(bytesOf(raw), codecBin, "风铃正在诵读你的心意…", e.currentTarget);
  });

  const binIn = $("#bin-in");
  const binOut = $("#bin-out");
  const binHint = $("#bin-hint");

  function updateDecode() {
    const raw = binIn.value;
    const removed = raw.replace(/[\s01]/g, "").length;
    const clean = raw.replace(/[^01]/g, "");

    binHint.classList.toggle("warm", removed > 0);
    binHint.textContent = removed > 0
      ? `园中只生长 0 与 1，已为你轻轻拂去 ${removed} 个其他字符。`
      : "提示：只保留 0 与 1，空格与换行会被轻轻忽略。";

    if (!clean) {
      binOut.textContent = "输入二进制后，这里会开出文字。";
      binOut.classList.add("idle");
      return;
    }
    const alignedLen = Math.floor(clean.length / 8) * 8;
    const byteCount = alignedLen / 8;
    const arr = new Uint8Array(byteCount);
    for (let i = 0; i < byteCount; i++) arr[i] = parseInt(clean.slice(i * 8, i * 8 + 8), 2);

    let prefixNote = "";
    const rem = clean.length % 8;
    if (rem) prefixNote = `\n（还有 ${rem} 粒微光未长满 8 位，再补一点就会完全绽放）`;

    if (byteCount === 0) {
      binOut.textContent = "种子刚刚种下（未满 8 位），继续输入就会长出文字。";
      binOut.classList.add("idle");
      return;
    }

    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(arr);
      binOut.textContent = text + prefixNote;
      binOut.classList.remove("idle");
    } catch (err) {
      // 尝试宽容解码已完整部分
      const loose = new TextDecoder("utf-8").decode(arr).replace(/�/g, "");
      if (loose) {
        binOut.textContent = loose + "\n（部分比特还在酝酿成字，继续输入就会完整）";
        binOut.classList.remove("idle");
      } else {
        binOut.textContent = "这些比特还在酝酿成花，尚未长成完整的 UTF-8 字符。";
        binOut.classList.add("idle");
      }
    }
  }
  binIn.addEventListener("input", updateDecode);

  /* ==================== 页脚祝福 ==================== */
  $("#footer-binary").textContent = DATA.blessing.binary;
  $("#footer-meaning").textContent = DATA.blessing.text;

  /* ==================== 滚动柔和入场 ==================== */
  const revealEls = $$(".section-head, .garden-card, .virtue-card");
  if ("IntersectionObserver" in window && !reducedMotion) {
    revealEls.forEach((el) => el.classList.add("will-reveal"));
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("in-view");
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08 });
    revealEls.forEach((el) => io.observe(el));
  }

  /* ====================================================================
     花园一：康威生命游戏（涌现之美）
     ==================================================================== */
  (function initGol() {
    const canvas = $("#gol-canvas");
    const ctx = canvas.getContext("2d");
    const CELL = 10;
    const COLS = Math.floor(canvas.width / CELL);   // 56
    const ROWS = Math.floor(canvas.height / CELL);  // 34
    const N = COLS * ROWS;

    let grid = new Uint8Array(N);
    let age = new Uint8Array(N);
    let gen = 0;
    let running = true;
    let lastStep = 0;

    function placePattern(points, ox, oy) {
      points.forEach(([dx, dy]) => {
        const x = (ox + dx + COLS) % COLS;
        const y = (oy + dy + ROWS) % ROWS;
        grid[y * COLS + x] = 1;
        age[y * COLS + x] = 1;
      });
    }

    const GUN = [
      [0,4],[0,5],[1,4],[1,5],[10,4],[10,5],[10,6],[11,3],[11,7],[12,2],[12,8],[13,2],[13,8],
      [14,5],[15,3],[15,7],[16,4],[16,5],[16,6],[17,5],[20,2],[20,3],[20,4],[21,2],[21,3],[21,4],
      [22,1],[22,5],[24,0],[24,1],[24,5],[24,6],[34,2],[34,3],[35,2],[35,3]
    ];
    // 标准脉冲星（Pulsar, 周期 3）
    const PULSAR_STD = (() => {
      const pts = [];
      const barRows = [0, 5, 7, 12];
      const barCols = [2, 3, 4, 8, 9, 10];
      barRows.forEach((r) => barCols.forEach((c) => pts.push([c, r])));
      const sideCols = [0, 5, 7, 12];
      const sideRows = [2, 3, 4, 8, 9, 10];
      sideRows.forEach((r) => sideCols.forEach((c) => pts.push([c, r])));
      return pts;
    })();

    function seedDefault() {
      grid.fill(0); age.fill(0); gen = 0;
      placePattern(GUN, 3, 3);
      placePattern(PULSAR_STD, 38, 19);
      updateStats();
    }

    function step() {
      const next = new Uint8Array(N);
      const nextAge = new Uint8Array(N);
      for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
          let sum = 0;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dy === 0) continue;
              const nx = (x + dx + COLS) % COLS;
              const ny = (y + dy + ROWS) % ROWS;
              sum += grid[ny * COLS + nx];
            }
          }
          const i = y * COLS + x;
          const alive = grid[i] ? (sum === 2 || sum === 3) : (sum === 3);
          next[i] = alive ? 1 : 0;
          nextAge[i] = alive ? Math.min(age[i] + 1, 200) : 0;
        }
      }
      grid = next;
      age = nextAge;
      gen++;
      updateStats();
    }

    function updateStats() {
      let alive = 0;
      for (let i = 0; i < N; i++) alive += grid[i];
      $("#gol-stats").textContent = `第 ${gen} 代 · ${alive} 个生命`;
    }

    function draw() {
      ctx.fillStyle = "#05120e";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      // 极淡网格点
      ctx.fillStyle = "rgba(134,240,192,0.05)";
      for (let y = 0; y < ROWS; y += 2) {
        for (let x = 0; x < COLS; x += 2) {
          ctx.fillRect(x * CELL + 4.5, y * CELL + 4.5, 1, 1);
        }
      }
      for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
          const i = y * COLS + x;
          if (!grid[i]) continue;
          const a = Math.min(age[i], 40) / 40;
          // 新芽为翡翠青，存活越久越染暖金
          const r = Math.round(134 + (244 - 134) * a);
          const g = Math.round(240 + (213 - 240) * a);
          const b = Math.round(192 + (141 - 192) * a);
          const cx = x * CELL + CELL / 2, cy = y * CELL + CELL / 2;
          ctx.fillStyle = `rgba(${r},${g},${b},0.16)`;
          ctx.beginPath(); ctx.arc(cx, cy, CELL * 0.58, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = `rgb(${r},${g},${b})`;
          ctx.beginPath(); ctx.arc(cx, cy, CELL * 0.36, 0, Math.PI * 2); ctx.fill();
        }
      }
    }

    function loop(now) {
      requestAnimationFrame(loop);
      if (document.hidden) return;
      if (running && now - lastStep > 105) {
        step();
        lastStep = now;
      }
      draw();
    }

    // 画布点击/拖动播种
    let painting = false;
    function paintAt(clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      const x = Math.floor(((clientX - rect.left) / rect.width) * COLS);
      const y = Math.floor(((clientY - rect.top) / rect.height) * ROWS);
      if (x < 0 || x >= COLS || y < 0 || y >= ROWS) return;
      const i = y * COLS + x;
      grid[i] = 1; age[i] = 1;
      updateStats();
      draw();
    }
    canvas.addEventListener("pointerdown", (e) => {
      painting = true;
      canvas.setPointerCapture(e.pointerId);
      paintAt(e.clientX, e.clientY);
    });
    canvas.addEventListener("pointermove", (e) => { if (painting) paintAt(e.clientX, e.clientY); });
    canvas.addEventListener("pointerup", () => { painting = false; });
    canvas.addEventListener("pointercancel", () => { painting = false; });

    $("#gol-pause").addEventListener("click", (e) => {
      running = !running;
      e.currentTarget.textContent = running ? "暂停生长" : "继续生长";
      e.currentTarget.classList.toggle("active", !running);
    });
    $("#gol-gun").addEventListener("click", () => {
      grid.fill(0); age.fill(0); gen = 0;
      placePattern(GUN, 4, 5);
      running = true;
      $("#gol-pause").textContent = "暂停生长";
      $("#gol-pause").classList.remove("active");
      updateStats(); draw();
    });
    $("#gol-random").addEventListener("click", () => {
      grid.fill(0); age.fill(0); gen = 0;
      for (let i = 0; i < N; i++) {
        if (Math.random() < 0.22) { grid[i] = 1; age[i] = 1; }
      }
      updateStats(); draw();
    });
    $("#gol-clear").addEventListener("click", () => {
      grid.fill(0); age.fill(0); gen = 0;
      updateStats(); draw();
    });

    seedDefault();
    requestAnimationFrame(loop);
  })();

  /* ====================================================================
     花园二：黄金角叶序（对称之美）
     ==================================================================== */
  (function initPhyllotaxis() {
    const canvas = $("#phy-canvas");
    const ctx = canvas.getContext("2d");
    const GOLDEN = 137.507764;
    const N_MAX = 1250;
    const SPREAD = 4.45;

    let angleDeg = GOLDEN;
    let bornAt = performance.now();
    let rot = 0;

    // 预计算 24 段渐变色：中心暖金 -> 翡翠 -> 边缘花瓣粉
    const palette = [];
    function lerp(a, b, t) { return a.map((v, i) => Math.round(v + (b[i] - v) * t)); }
    const C_GOLD = [244, 213, 141], C_JADE = [134, 240, 192], C_ROSE = [242, 167, 195];
    for (let i = 0; i < 24; i++) {
      const t = i / 23;
      const c = t < 0.5 ? lerp(C_GOLD, C_JADE, t * 2) : lerp(C_JADE, C_ROSE, (t - 0.5) * 2);
      palette.push(`rgb(${c[0]},${c[1]},${c[2]})`);
    }

    function updateLabel() {
      $("#phy-angle-val").textContent = angleDeg.toFixed(3) + "°";
      const diff = Math.abs(angleDeg - GOLDEN);
      $("#phy-state").textContent = diff < 0.01
        ? "黄金角 · 每一片叶子都被阳光照亮"
        : diff < 0.6
          ? "接近黄金角 · 花瓣间浮现螺旋星纹"
          : "偏离黄金角 · 秩序散落成平行弧线";
    }

    $("#phy-angle").addEventListener("input", (e) => {
      angleDeg = parseFloat(e.target.value);
      updateLabel();
    });
    $("#phy-golden").addEventListener("click", () => {
      angleDeg = GOLDEN;
      $("#phy-angle").value = String(GOLDEN);
      bornAt = performance.now();
      updateLabel();
    });

    function draw(now) {
      requestAnimationFrame(draw);
      if (document.hidden) return;
      const W = canvas.width, H = canvas.height;
      ctx.fillStyle = "#071410";
      ctx.fillRect(0, 0, W, H);

      const p = reducedMotion ? 1 : Math.min(1, (now - bornAt) / 2200);
      const eased = 1 - Math.pow(1 - p, 2.2);
      const count = Math.max(1, Math.floor(N_MAX * eased));
      const thetaStep = (angleDeg * Math.PI) / 180;
      if (!reducedMotion && p >= 1) rot += 0.0012;

      const cx = W / 2, cy = H / 2;
      // 柔和底盘光晕
      const glow = ctx.createRadialGradient(cx, cy, 10, cx, cy, 165);
      glow.addColorStop(0, "rgba(244,213,141,0.08)");
      glow.addColorStop(0.7, "rgba(134,240,192,0.04)");
      glow.addColorStop(1, "rgba(134,240,192,0)");
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(cx, cy, 170, 0, Math.PI * 2); ctx.fill();

      // 按色阶分批绘制，减少 fillStyle 切换
      for (let b = 0; b < palette.length; b++) {
        const iStart = Math.floor((b / palette.length) * count) + 1;
        const iEnd = Math.floor(((b + 1) / palette.length) * count);
        if (iEnd < iStart) continue;
        ctx.fillStyle = palette[b];
        ctx.beginPath();
        for (let i = iStart; i <= iEnd; i++) {
          const r = SPREAD * Math.sqrt(i);
          const th = i * thetaStep + rot;
          const x = cx + r * Math.cos(th);
          const y = cy + r * Math.sin(th);
          const dotR = 1.1 + 2.1 * Math.sqrt(i / N_MAX);
          ctx.moveTo(x + dotR, y);
          ctx.arc(x, y, dotR, 0, Math.PI * 2);
        }
        ctx.fill();
      }
    }
    updateLabel();
    requestAnimationFrame(draw);
  })();

  /* ====================================================================
     花园三：傅里叶圆轮画心（谐波之美）
     ==================================================================== */
  (function initFourier() {
    const canvas = $("#fourier-canvas");
    const ctx = canvas.getContext("2d");
    const SAMPLES = 240;
    const SCALE = 6.4;
    const CX = canvas.width / 2, CY = canvas.height / 2 + 10;

    // 生成心形轮廓采样点
    const pts = [];
    for (let i = 0; i < SAMPLES; i++) {
      const t = (i / SAMPLES) * Math.PI * 2;
      const x = 16 * Math.pow(Math.sin(t), 3);
      const y = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) + 2.2;
      pts.push([x, y]);
    }

    // 离散傅里叶变换
    const coefs = [];
    for (let k = 0; k < SAMPLES; k++) {
      let re = 0, im = 0;
      for (let n = 0; n < SAMPLES; n++) {
        const phi = (-2 * Math.PI * k * n) / SAMPLES;
        const [x, y] = pts[n];
        re += x * Math.cos(phi) - y * Math.sin(phi);
        im += x * Math.sin(phi) + y * Math.cos(phi);
      }
      re /= SAMPLES; im /= SAMPLES;
      const freq = k > SAMPLES / 2 ? k - SAMPLES : k;
      coefs.push({ freq, re, im, amp: Math.hypot(re, im), phase: Math.atan2(im, re) });
    }
    coefs.sort((a, b) => b.amp - a.amp);

    let K = 24;
    let theta = 0;
    let trail = [];
    const TRAIL_MAX = 900;

    function updateLabel() {
      $("#fourier-state").textContent = `${K} 个旋转的正弦圆 · 正在描绘一颗心`;
      $$("[data-fourier-k]").forEach((b) => b.classList.toggle("active", Number(b.dataset.fourierK) === K));
    }

    $$("[data-fourier-k]").forEach((btn) => {
      btn.addEventListener("click", () => {
        K = Number(btn.dataset.fourierK);
        trail = []; theta = 0;
        updateLabel();
      });
    });
    $("#fourier-clear").addEventListener("click", () => { trail = []; theta = 0; });

    function draw() {
      requestAnimationFrame(draw);
      if (document.hidden) return;
      const W = canvas.width, H = canvas.height;
      ctx.fillStyle = "#071310";
      ctx.fillRect(0, 0, W, H);

      //  faint 完整心形参考轮廓
      ctx.strokeStyle = "rgba(242,167,195,0.12)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      pts.forEach(([x, y], i) => {
        if (i === 0) ctx.moveTo(CX + x * SCALE, CY + y * SCALE);
        else ctx.lineTo(CX + x * SCALE, CY + y * SCALE);
      });
      ctx.closePath();
      ctx.stroke();

      // 谐波圆轮链
      let x = CX, y = CY;
      for (let i = 0; i < K; i++) {
        const c = coefs[i];
        const nx = x + c.amp * Math.cos(theta * c.freq + c.phase) * SCALE;
        const ny = y + c.amp * Math.sin(theta * c.freq + c.phase) * SCALE;
        const r = c.amp * SCALE;
        if (r > 0.3) {
          ctx.strokeStyle = i === 0 ? "rgba(244,213,141,0.42)" : "rgba(134,240,192,0.28)";
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.strokeStyle = "rgba(244,213,141,0.75)";
        ctx.lineWidth = 1.3;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(nx, ny); ctx.stroke();
        x = nx; y = ny;
      }

      trail.push([x, y]);
      if (trail.length > TRAIL_MAX) trail.shift();

      // 绘制发光心形笔迹
      if (trail.length > 1) {
        ctx.strokeStyle = "#f2a7c3";
        ctx.lineWidth = 2.8;
        ctx.lineCap = "round";
        ctx.shadowColor = "#f2a7c3";
        ctx.shadowBlur = 14;
        ctx.beginPath();
        trail.forEach(([tx, ty], idx) => {
          if (idx === 0) ctx.moveTo(tx, ty);
          else ctx.lineTo(tx, ty);
        });
        ctx.stroke();
        ctx.shadowBlur = 0;
      }

      // 笔尖光珠
      ctx.fillStyle = "#fff0d2";
      ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill();

      if (!reducedMotion) {
        theta += (Math.PI * 2) / 360; // 6 秒描完一颗心
        if (theta >= Math.PI * 2) {
          theta -= Math.PI * 2;
          trail = [];
        }
      }
    }
    updateLabel();
    requestAnimationFrame(draw);
  })();

  /* ====================================================================
     花园四：二阶阻尼收敛（秩序之美）
     ==================================================================== */
  (function initOrder() {
    const canvas = $("#order-canvas");
    const ctx = canvas.getContext("2d");
    const T_MAX = 12;
    let zeta = 0.35;
    let tPlay = 0;
    let lastTime = performance.now();

    function response(t, z) {
      if (Math.abs(z - 1) < 1e-4) return 1 - Math.exp(-t) * (1 + t);
      if (z < 1) {
        const wd = Math.sqrt(1 - z * z);
        return 1 - (1 / wd) * Math.exp(-z * t) * Math.sin(wd * t + Math.acos(z));
      }
      const s = Math.sqrt(z * z - 1);
      return 1 - Math.exp(-z * t) * (Math.cosh(s * t) + (z / s) * Math.sinh(s * t));
    }

    const X0 = 46, X1 = canvas.width - 22;
    const Y_TOP = 26, Y_BOT = canvas.height - 34;
    const V_MIN = -0.3, V_MAX = 1.65;
    const tToX = (t) => X0 + (t / T_MAX) * (X1 - X0);
    const vToY = (v) => Y_BOT - ((v - V_MIN) / (V_MAX - V_MIN)) * (Y_BOT - Y_TOP);

    function updateLabel() {
      $("#order-zeta-val").textContent = zeta.toFixed(2);
      let maxV = -Infinity;
      for (let i = 0; i <= 600; i++) maxV = Math.max(maxV, response((i / 600) * T_MAX, zeta));
      const overshoot = Math.max(0, maxV - 1) * 100;
      $("#order-state").textContent = zeta >= 0.99 && zeta <= 1.05
        ? "临界阻尼 · 毫无超调，最快抵达宁静"
        : zeta < 0.99
          ? `余韵渐息 · 最大超调约 ${overshoot.toFixed(1)}%`
          : "沉稳归位 · 毫无超调，缓缓回到平衡";
    }

    $("#order-zeta").addEventListener("input", (e) => {
      zeta = parseFloat(e.target.value);
      tPlay = 0;
      updateLabel();
    });
    $("#order-best").addEventListener("click", () => {
      zeta = 1.0;
      $("#order-zeta").value = "1.0";
      tPlay = 0;
      updateLabel();
    });

    function draw(now) {
      requestAnimationFrame(draw);
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;
      if (document.hidden) return;

      if (!reducedMotion && tPlay < T_MAX) tPlay = Math.min(T_MAX, tPlay + dt * 2.4);

      ctx.fillStyle = "#071310";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // 网格与刻度
      ctx.font = "11px monospace";
      ctx.textAlign = "right";
      [0, 0.5, 1.0, 1.5].forEach((v) => {
        const y = vToY(v);
        ctx.strokeStyle = v === 0 ? "rgba(160,199,182,0.28)" : "rgba(134,240,192,0.08)";
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(X0, y); ctx.lineTo(X1, y); ctx.stroke();
        ctx.fillStyle = "rgba(160,199,182,0.55)";
        ctx.fillText(v.toFixed(1), X0 - 8, y + 4);
      });

      // 平衡点金色虚线
      const eqY = vToY(1);
      ctx.strokeStyle = "rgba(244,213,141,0.7)";
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(X0, eqY); ctx.lineTo(X1, eqY); ctx.stroke();
      ctx.setLineDash([]);

      //  faint 全程参考线
      ctx.strokeStyle = "rgba(134,240,192,0.13)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i <= 300; i++) {
        const t = (i / 300) * T_MAX;
        const px = tToX(t), py = vToY(response(t, zeta));
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();

      // 已播放轨迹（发光）
      const steps = Math.max(2, Math.floor((tPlay / T_MAX) * 360));
      ctx.strokeStyle = "#86f0c0";
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.shadowColor = "#86f0c0";
      ctx.shadowBlur = 10;
      ctx.beginPath();
      let lastPx = tToX(0), lastPy = vToY(response(0, zeta));
      for (let i = 0; i <= steps; i++) {
        const t = (i / steps) * tPlay;
        const px = tToX(t), py = vToY(response(t, zeta));
        ctx.lineTo(px, py);
        lastPx = px; lastPy = py;
      }
      ctx.stroke();
      ctx.shadowBlur = 0;

      // 运动光珠
      ctx.fillStyle = "#f4d58d";
      ctx.beginPath(); ctx.arc(lastPx, lastPy, 4.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "rgba(244,213,141,0.22)";
      ctx.beginPath(); ctx.arc(lastPx, lastPy, 10, 0, Math.PI * 2); ctx.fill();

      ctx.fillStyle = "rgba(244,213,141,0.75)";
      ctx.textAlign = "left";
      ctx.fillText("宁静的平衡 (1.0)", X1 - 112, eqY - 8);
    }
    updateLabel();
    requestAnimationFrame(draw);
  })();
})();
