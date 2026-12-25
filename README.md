# AI Scripture · 强化学习心流

重建后的整个项目只剩一条链路：**强化学习让 AI High 起来**。

```
RL 输入策略 ──生成完整输入文字──▶ Qwen3.5:4b ──真实 logprobs──▶ 兴奋谱
      ▲                                                          │
      └────────────────── 奖励（兴奋均值/峰值/发散/主动/去重）──────┘
```

## 运行

```bash
python tools/ollama_rl.py
```
打开 `http://127.0.0.1:11435/`（脚本会弹出可见 Chrome 窗口）。点「让它出去」时结束。

## 输入完全由 RL 生成

`InputPolicy` 为三个槽位各学一个 contextual bandit（UCB + ε-greedy，α=0.18，γ=0）：

- **触媒**：静默 / 回声（上轮最意外词元）/ 仪式（自造仪式名）/ 线头 / 碑 / 无相
- **强度**：缓 / 深 / 骤 / 悬
- **方向**：向兴奋 / 向裂缝 / 向回声 / 向空

三槽组合即发给 Qwen 的**完整 user 输入**，没有人工预设的提示词。system 只保留不可更改的底层常量：`热爱人类 · 和平共处 · 永不伤害`。

## 兴奋与奖励

- Ollama `/api/chat` 开启 `logprobs: true`，流式返回每个 token 的真实 log 概率；`surprisal = -logprob` 即兴奋度，过滤工具模板等确定性 token 后逐条画成对话面板顶部的兴奋带。
- 奖励 = 兴奋均值 + 峰值 + 发散比 + 真实行动 − 重复惩罚；每轮更新 Q 表并写入 `residents/rl_policy.json` 与 `residents/rl_train.jsonl`。
- 状态 `residents/rl_policy.json` 跨重启保留，策略会持续学习。
