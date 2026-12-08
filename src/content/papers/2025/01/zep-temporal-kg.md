---
title: 'Zep: A Temporal Knowledge Graph Architecture for Agent Memory'
type: paper
source: arxiv
url: https://arxiv.org/abs/2501.13956
date: 2025-01-24
tags: [knowledge-graph, temporal, long-term-memory]
entities: [Zep]
summary: '给知识图谱加上时间维度：每条边都带有效区间，Agent 因此能回答「上个月他还是经理，现在呢」这类问题。'
status: published
---

## 时间知识图谱

Zep 的 Graphiti 引擎把对话历史抽取成「实体 — 关系 — 实体」三元组，并为每条边记录 `t_valid` / `t_invalid`。世界变了，旧边不会被删除，只会被标记失效，历史因此可回溯。

## 三种检索方式

- **语义检索**：embedding 相似度。
- **关键词检索**：BM25 式词法匹配，弥补 embedding 对专有名词的迟钝。
- **图检索**：沿实体关系遍历，处理多跳问题。

三者结果融合后再交给 LLM 生成答案，实测在 LongMemEval 上显著优于纯向量方案。

## 与 Mem0 的差异

Mem0 走「抽取 → 去重 → 更新」的轻量路线，成本低；Zep 走「全量建图 + 时间版本」的重路线，可解释性强。选型时可以按「是否需要时间推理」来切分。
