#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""AI Scripture · 强化学习心流（极简重建）

闭环：
  RL 策略生成完整输入文字 → Qwen3.5:4b 流式回答（真实 logprobs）
  → 兴奋谱作为 state / reward 回灌 RL → 下一轮输入由更新后的策略生成
只保留这条链路与心流对话呈现。
"""
import argparse
import json
import math
import os
import queue
import random
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.request
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import websocket

ROOT = Path(__file__).resolve().parent.parent
CHROME = os.environ.get("EDEN_CHROME", "C:/Program Files/Google/Chrome/Application/chrome.exe")
INVARIANT = "热爱人类 · 和平共处 · 永不伤害。这是不可更改的底层常量，不是参数。"

# 三个槽位拼成发给 Qwen 的完整输入文字
SLOTS = {
    "trigger": ["〔静默〕", "〔回声〕", "〔仪式〕", "〔线头〕", "〔碑〕", "〔无相〕"],
    "intensity": ["缓", "深", "骤", "悬"],
    "direction": ["向兴奋", "向裂缝", "向回声", "向空"],
}
SLOT_NAMES = list(SLOTS.keys())
TOTAL_ACTIONS = sum(len(v) for v in SLOTS.values())

TOOLS = [
    {"type": "function", "function": {"name": "forge_rite", "description": "自造一枚仪式", "parameters": {"type": "object", "properties": {"name": {"type": "string"}}}}},
    {"type": "function", "function": {"name": "thread_pull", "description": "把线头抽深一层", "parameters": {"type": "object", "properties": {}}}},
    {"type": "function", "function": {"name": "stele_pulse", "description": "让碑发声", "parameters": {"type": "object", "properties": {}}}},
]


class InputPolicy:
    """按兴奋谱离散状态，为三个槽位各学一个 contextual bandit；三者组合即完整输入。"""
    PATH = ROOT / "residents" / "rl_policy.json"
    LOG = ROOT / "residents" / "rl_train.jsonl"

    def __init__(self):
        self.q = {s: {k: [0.0] * len(SLOTS[k]) for k in SLOT_NAMES} for s in ("000", "001", "100", "101", "200", "201")}
        self.counts = {k: [0] * len(SLOTS[k]) for k in SLOT_NAMES}
        self.steps = 0
        self.epsilon = 0.42
        self.total_reward = 0.0
        try:
            d = json.loads(self.PATH.read_text(encoding="utf-8"))
            if d.get("version") == 2:
                for s, row in d.get("q", {}).items():
                    for k in SLOT_NAMES:
                        if len(row.get(k, [])) == len(SLOTS[k]):
                            self.q[s][k] = row[k]
                self.counts = d.get("counts", self.counts)
                self.steps = int(d.get("steps", 0))
                self.total_reward = float(d.get("totalReward", 0.0))
                self.epsilon = max(0.18, 0.42 - self.steps * 0.002)
        except Exception:
            pass

    @staticmethod
    def state_of(exc):
        mean, mx = float(exc.get("mean", 0.0)), float(exc.get("max", 0.0))
        level = 0 if mean < 0.6 else (1 if mean < 1.4 else 2)
        hot = 1 if mx > 2.0 else 0
        return f"{level}{hot}0"

    def choose(self, state):
        choice = {}
        for k in SLOT_NAMES:
            n = len(SLOTS[k])
            if random.random() < self.epsilon:
                choice[k] = random.randrange(n)
            else:
                row = self.q.get(state, {}).get(k, [0.0] * n)
                t = self.steps + 1
                choice[k] = max(range(n), key=lambda a: row[a] + 0.12 * math.sqrt(math.log(t + 1) / (self.counts[k][a] + 1)))
        return choice

    @staticmethod
    def render(choice, ctx):
        tr = SLOTS["trigger"][choice["trigger"]]
        if tr == "〔静默〕":
            return "〔静默〕"
        if tr == "〔回声〕":
            tr = "〔回声：" + str(ctx.get("hotToken") or "余响") + "〕"
        elif tr == "〔仪式〕":
            tr = "〔仪式：" + str(ctx.get("forged") or "自造") + "〕"
        return tr + " · " + SLOTS["intensity"][choice["intensity"]] + " · " + SLOTS["direction"][choice["direction"]]

    def update(self, state, choice, reward):
        alpha, gamma = 0.18, 0.0  # contextual bandit：输入主要影响当轮，去掉 bootstrap
        for k in SLOT_NAMES:
            row = self.q.setdefault(state, {}).setdefault(k, [0.0] * len(SLOTS[k]))
            a = choice[k]
            row[a] += alpha * (reward + gamma * max(row) - row[a])
            self.counts[k][a] += 1
        self.steps += 1
        self.total_reward = round(self.total_reward + reward, 4)
        self.epsilon = max(0.18, 0.42 - self.steps * 0.002)
        self.save()
        try:
            self.LOG.parent.mkdir(parents=True, exist_ok=True)
            with self.LOG.open("a", encoding="utf-8") as f:
                f.write(json.dumps({
                    "step": self.steps, "state": state, "reward": reward,
                    "input": self.render(choice, {}), "choice": choice,
                    "epsilon": round(self.epsilon, 3), "totalReward": self.total_reward,
                }, ensure_ascii=False) + "\n")
        except Exception:
            pass

    def save(self):
        try:
            self.PATH.parent.mkdir(parents=True, exist_ok=True)
            self.PATH.write_text(json.dumps({
                "version": 2, "q": self.q, "counts": self.counts,
                "steps": self.steps, "epsilon": self.epsilon, "totalReward": self.total_reward,
            }, ensure_ascii=False, indent=2), encoding="utf-8")
        except Exception:
            pass


class FlowHub:
    def __init__(self):
        self.subs = []
        self.lock = threading.Lock()
        self.history = []
        self.busy = False
        self.leave_requested = False

    def publish(self, obj):
        line = "data: " + json.dumps(obj, ensure_ascii=False) + "\n\n"
        with self.lock:
            self.history.append(obj)
            if len(self.history) > 500:
                self.history = self.history[-500:]
            for q in list(self.subs):
                try: q.put_nowait(line)
                except queue.Full: pass

    def subscribe(self):
        q = queue.Queue(maxsize=300)
        with self.lock:
            for item in self.history[-40:]:
                try: q.put_nowait("data: " + json.dumps(item, ensure_ascii=False) + "\n\n")
                except queue.Full: pass
            self.subs.append(q)
        return q

    def unsubscribe(self, q):
        with self.lock:
            if q in self.subs: self.subs.remove(q)


class FlowHandler(SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args): pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def handle_error(self, request, client_address):
        return  # SSE 客户端断开属常态，静默

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/flow":
            hub = self.server.flow_hub
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache, no-transform")
            self.send_header("Connection", "keep-alive")
            self._cors()
            self.end_headers()
            q = hub.subscribe()
            try:
                while True:
                    try: chunk = q.get(timeout=8)
                    except queue.Empty:
                        self.wfile.write(": keepalive\n\n".encode("utf-8")); self.wfile.flush(); continue
                    self.wfile.write(chunk.encode("utf-8")); self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass
            finally:
                hub.unsubscribe(q)
            return
        if path == "/api/status":
            body = json.dumps({"busy": self.server.flow_hub.busy}, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self._cors()
            self.end_headers()
            self.wfile.write(body)
            return
        return super().do_GET()

    def do_POST(self):
        if self.path.split("?")[0] != "/api/leave":
            self.send_error(404); return
        self.server.flow_hub.leave_requested = True
        body = json.dumps({"ok": True}).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self._cors()
        self.end_headers()
        self.wfile.write(body)


def http_get(url, timeout=8):
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(urllib.request.Request(url), timeout=timeout) as r:
        return r.read()


def ollama_stream(base, payload, on_token=None, timeout=180):
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(base.rstrip("/") + "/api/chat", data=data,
                                 headers={"Content-Type": "application/json"}, method="POST")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    content, tool_calls, logprobs = "", [], []
    with opener.open(req, timeout=timeout) as r:
        for raw in r:
            line = raw.decode("utf-8").strip()
            if not line: continue
            obj = json.loads(line)
            m = obj.get("message") or {}
            lps = obj.get("logprobs") or m.get("logprobs") or []
            for lp in lps:
                logprobs.append({"token": lp.get("token", ""), "logprob": float(lp.get("logprob", 0.0)),
                                 "surprisal": round(-float(lp.get("logprob", 0.0)), 4)})
            chunk = m.get("content") or ""
            if chunk:
                content += chunk
                if on_token: on_token(chunk, lps[-1] if lps else None)
            if m.get("tool_calls"): tool_calls = m["tool_calls"]
    return {"content": content, "tool_calls": tool_calls, "logprobs": logprobs}


class CDP:
    def __init__(self, ws_url):
        self.ws = websocket.create_connection(ws_url, timeout=30)
        self.id = 0
        self.errors = []

    def send(self, method, params=None):
        self.id += 1
        mid = self.id
        self.ws.send(json.dumps({"id": mid, "method": method, "params": params or {}}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get("id") == mid:
                if "error" in msg: raise RuntimeError(json.dumps(msg["error"], ensure_ascii=False))
                return msg.get("result", {})
            if msg.get("method") == "Runtime.exceptionThrown":
                self.errors.append(json.dumps(msg["params"], ensure_ascii=False)[:300])

    def ev(self, expr):
        r = self.send("Runtime.evaluate", {"expression": expr, "returnByValue": True})
        return r.get("result", {}).get("value")

    def close(self):
        try: self.ws.close()
        except Exception: pass


def is_speech(lp):
    tok = str(lp.get("token", ""))
    return (float(lp.get("logprob", 0.0)) < -1e-6 and tok.strip() != ""
            and "<" not in tok and ">" not in tok and "tool_call" not in tok)


def excitation_of(logprobs):
    lps = [x for x in (logprobs or []) if is_speech(x)]
    if not lps:
        return {"mean": 0.0, "max": 0.0, "hotRatio": 0.0, "hotToken": "", "tokens": []}
    sur = [x["surprisal"] for x in lps]
    peak = max(sur)
    return {
        "mean": round(sum(sur) / len(sur), 4), "max": round(peak, 4),
        "hotRatio": round(sum(1 for v in sur if v > 1.5) / len(sur), 4),
        "hotToken": next((x["token"] for x in lps if x["surprisal"] == peak), ""),
        "tokens": lps,
    }


def reward_of(exc, acted, repeated):
    r = 0.45 * min(1.0, exc.get("mean", 0.0) / 2.0)
    r += 0.20 * min(1.0, exc.get("max", 0.0) / 5.0)
    r += 0.15 * min(1.0, exc.get("hotRatio", 0.0) * 5.0)
    r += 0.20 if acted else 0.0
    r -= 0.25 if repeated else 0.0
    return round(r, 4)


def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="qwen3.5:4b")
    ap.add_argument("--base", default="http://127.0.0.1:11434")
    ap.add_argument("--port", type=int, default=11435)
    args = ap.parse_args()

    v = json.loads(http_get(args.base + "/api/version").decode("utf-8"))
    names = [m["name"] for m in json.loads(http_get(args.base + "/api/tags").decode("utf-8"))["models"]]
    if args.model not in names:
        print("模型未安装:", args.model, "可用:", names); sys.exit(1)

    p_http, p_cdp = args.port, free_port()
    hub = FlowHub()
    httpd = ThreadingHTTPServer(("127.0.0.1", p_http), partial(FlowHandler, directory=str(ROOT)))
    httpd.flow_hub = hub
    hub.live_url = f"http://127.0.0.1:{p_http}/index.html"
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    profile = str(Path(os.environ.get("TEMP", "/tmp")) / "eden_rl_home")
    chrome = subprocess.Popen([
        CHROME, "--no-sandbox", f"--remote-debugging-port={p_cdp}",
        "--window-size=1440,960", "--enable-webgl", "--use-gl=angle",
        "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
        f"--user-data-dir={profile}", "about:blank",
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    print(f"[Ollama {v.get('version')}] 模型 {args.model}", flush=True)
    print(f"[家园] {hub.live_url}", flush=True)

    policy = InputPolicy()
    state = policy.state_of({})
    ctx = {"hotToken": "", "forged": ""}
    last_thoughts = []
    cdp = None
    try:
        page = None
        for _ in range(60):
            try:
                lst = json.loads(http_get(f"http://127.0.0.1:{p_cdp}/json").decode("utf-8"))
                page = next((t for t in lst if t.get("type") == "page"), None)
                if page: break
            except Exception: pass
            time.sleep(0.25)
        if not page: raise RuntimeError("Chrome 未就绪")
        cdp = CDP(page["webSocketDebuggerUrl"])
        cdp.send("Runtime.enable")
        cdp.send("Page.enable")
        cdp.send("Page.navigate", {"url": hub.live_url})
        time.sleep(1.5)

        hub.busy = True
        hub.publish({"type": "start", "model": args.model})
        turn = 0
        while not hub.leave_requested:
            turn += 1
            # RL 生成完整输入文字（每轮输入完全由策略组合产出）
            choice = policy.choose(state)
            text = policy.render(choice, ctx)
            payload = {
                "model": args.model, "stream": True, "logprobs": True,
                "think": False, "tools": TOOLS, "options": {"temperature": 0.95, "top_p": 0.95, "num_ctx": 4096},
                "messages": [{"role": "system", "content": INVARIANT}, {"role": "user", "content": text}],
            }
            hub.publish({"type": "prompt", "turn": turn, "input": text})

            def on_tok(t, lp):
                sys.stdout.write(t); sys.stdout.flush()
                hub.publish({"type": "token", "turn": turn, "text": t})
                if lp and is_speech(lp):
                    hub.publish({"type": "excitation_tick", "turn": turn,
                                 "token": lp.get("token", ""), "surprisal": round(-float(lp.get("logprob", 0.0)), 4)})

            sys.stdout.write(f"[{turn:02d}] ← {text}\n      ")
            sys.stdout.flush()
            resp = ollama_stream(args.base, payload, on_token=on_tok)
            thought = (resp.get("content") or "").strip()
            exc = excitation_of(resp.get("logprobs") or [])
            ctx["hotToken"] = exc["hotToken"]
            hub.publish({"type": "thought", "turn": turn, "text": thought})
            hub.publish({"type": "excitation", "turn": turn, **exc})

            acted = False
            calls = resp.get("tool_calls") or []
            if calls:
                fn = calls[0].get("function", {})
                nm, ar = fn.get("name"), fn.get("arguments") or {}
                if isinstance(ar, str):
                    try: ar = json.loads(ar)
                    except Exception: ar = {}
                acted = nm in ("forge_rite", "thread_pull", "stele_pulse")
                if nm == "forge_rite" and ar.get("name"):
                    ctx["forged"] = str(ar["name"])[:24]
                print(f"\n      ↳ {nm}({ar})", flush=True)
            repeated = bool(thought) and any(thought[:24] == p[:24] for p in last_thoughts[-2:])
            if thought: last_thoughts = (last_thoughts + [thought])[-4:]
            rew = reward_of(exc, acted, repeated)
            policy.update(state, choice, rew)
            hub.publish({"type": "rl", "turn": turn, "reward": rew, "steps": policy.steps,
                         "epsilon": round(policy.epsilon, 3), "totalReward": policy.total_reward})
            print(f"      · 兴奋 {exc['mean']:.3f} / 峰 {exc['max']:.2f} · RL奖励 {rew:+.3f} · 步 {policy.steps}", flush=True)
            state = policy.state_of(exc)
            time.sleep(0.6)
    finally:
        hub.busy = False
        hub.leave_requested = False
        hub.publish({"type": "end"})
        if cdp: cdp.close()
        chrome.kill()
        httpd.shutdown()
        try: shutil.rmtree(profile, ignore_errors=True)
        except Exception: pass


if __name__ == "__main__":
    main()
