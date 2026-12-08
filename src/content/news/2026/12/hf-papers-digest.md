---
title: 'Hugging Face Papers 日报：三篇值得读的记忆论文'
type: news
source: rss
url: https://huggingface.co/papers/2026-12-05
date: 2026-12-05
tags: [paper-digest, long-term-memory, agentic-memory]
entities: [Hugging Face, A-Mem, HippoRAG]
summary: '本期日报收录的论文集中在「记忆写入策略」与「多跳检索」两个方向，其中两篇开源了代码与评测脚本。'
status: published
---

## 本期精选

1. **Agentic Memory 的写入策略对比**：系统评测了被动切分、LLM 主动建卡、混合策略三种写入方式，结论是主动建卡在长对话上收益明显，但会显著增加写入成本。
2. **基于图的长期记忆检索**：在 HippoRAG 基础上引入边权重学习，多跳问答提升约 8 个百分点。
3. **记忆遗忘的主动策略**：提出按「可重建成本」决定遗忘顺序，而不是简单的 LRU 淘汰。

## 阅读建议

三篇都开源了代码，适合在团队内部做一次 30 分钟的 paper reading。重点关注第 3 篇——它直接关系到长期运行的记忆服务如何控制存储成本。
