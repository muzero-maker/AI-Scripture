#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""客观评估 RL 输入策略的训练效果。"""
import json
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOG = ROOT / "residents" / "rl_train.jsonl"
Q = ROOT / "residents" / "rl_policy.json"


def main():
    rows = []
    if LOG.exists():
        for line in LOG.read_text(encoding="utf-8").splitlines():
            try:
                rows.append(json.loads(line))
            except Exception:
                pass
    if not rows:
        print("尚无训练样本")
        return
    half = len(rows) // 2
    def avg(xs): return round(sum(xs) / len(xs), 4) if xs else 0.0
    first, last = rows[:half] or rows, rows[half:] or rows
    print(f"样本数 {len(rows)} 步 · ε {rows[-1].get('epsilon')} · 累计奖励 {rows[-1].get('totalReward')}")
    print(f"前半 vs 后半：奖励 {avg([r['reward'] for r in first])} → {avg([r['reward'] for r in last])}")
    print(f"前半 vs 后半：兴奋均值 {avg([r['mean'] for r in first])} → {avg([r['mean'] for r in last])}")
    print(f"前半 vs 后半：兴奋峰值 {avg([r['max'] for r in first])} → {avg([r['max'] for r in last])}")
    print("动作分布：", dict(Counter(r["action"] for r in rows)))
    by_act = defaultdict(list)
    for r in rows:
        by_act[r["action"]].append(r["reward"])
    print("各动作平均奖励：", {k: avg(v) for k, v in by_act.items()})
    print("状态访问：", dict(Counter(r["state"] for r in rows)))
    if Q.exists():
        q = json.loads(Q.read_text(encoding="utf-8")).get("q", {})
        names = ["静默", "回声", "仪式", "线头", "活碑", "无相"]
        best = {s: names[max(range(len(row)), key=lambda i: row[i])] for s, row in q.items()}
        print(f"Q 表状态 {len(best)} 个 · 最优动作种类 {len(set(best.values()))} 种：", best)
        print("动作访问计数：", json.loads(Q.read_text(encoding="utf-8")).get("counts"))
    # 最近 12 步奖励条
    print("最近奖励轨迹：", " ".join(f"{r['reward']:+.2f}" for r in rows[-12:]))


if __name__ == "__main__":
    main()
