---
title: 'Generative Agents: Interactive Simulacra of Human Behavior'
type: paper
source: arxiv
url: https://arxiv.org/abs/2304.03442
date: 2023-04-07
tags: [memory-stream, generative-agents, long-term-memory]
entities: [Generative Agents]
summary: '用「记忆流 + 检索 + 反思」三件套让 25 个 Agent 在小镇里自发组织出情人节派对，是后续几乎所有 Agent 记忆工作的起点。'
status: published
---

## 记忆流（Memory Stream）

每个 Agent 维护一条按时间戳追加的记录流，把观察、对话、反思全部写入，容量随时间线性增长。关键问题不是「存什么」，而是「检索什么」。

## 三段打分检索

检索时对每条记忆计算三个分数并加权求和：

- **Recency**：随时间指数衰减，越近权重越高。
- **Importance**：由 LLM 打 1–10 分，刻画这条记忆的「分量」。
- **Relevance**：与当前查询的 embedding 余弦相似度。

这套打分公式后来被 Mem0、Letta 等系统反复借用，几乎成了事实标准。

## 反思机制

当记忆积累到一定量后，Agent 会定期让 LLM 回看近期记忆、归纳出更高层的结论（例如「某人一直在为考试焦虑」），再把结论写回记忆流。反思让记忆从「日志」变成「认知」。

## 对工程实践的启示

论文的价值不在架构图，而在于证明了：**记忆的写入策略比存储介质更影响行为质量**。今天多数记忆框架仍在这三段打分与反思的框架内做工程优化。
