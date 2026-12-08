---
title: 'Generative Agents: Interactive Simulacra of Human Behavior'
type: paper
source: arxiv
url: https://arxiv.org/abs/2304.03442
date: 2023-04-07
tags: [memory-stream, generative-agents, long-term-memory]
entities: [Generative Agents]
authors: ['Joon Sung Park 等', 'Stanford University']
summary: '用「记忆流 + 检索 + 反思」三件套让 25 个 Agent 在小镇里自发组织出情人节派对，是后续几乎所有 Agent 记忆工作的起点。'
bullets:
  - '记忆流：观察、对话、反思全部按时间戳追加写入，容量随时间线性增长，核心问题是「检索什么」而非「存什么」'
  - '三段打分检索：Recency（时间指数衰减）+ Importance（LLM 打 1–10 分）+ Relevance（embedding 相似度），加权求和，被 Mem0、Letta 等反复借用成为事实标准'
  - '反思机制：记忆积累后定期让 LLM 回看归纳高层结论再写回流，记忆从「日志」变成「认知」'
  - '启示：记忆的写入策略比存储介质更影响行为质量'
status: published
---
