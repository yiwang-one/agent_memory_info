---
title: 'Zep: A Temporal Knowledge Graph Architecture for Agent Memory'
type: paper
source: arxiv
url: https://arxiv.org/abs/2501.13956
date: 2025-01-24
tags: [knowledge-graph, temporal, long-term-memory]
entities: [Zep]
authors: ['Preston Rasmussen 等', 'Zep AI']
summary: '给知识图谱加上时间维度：每条边都带有效区间，Agent 因此能回答「上个月他还是经理，现在呢」这类问题。'
bullets:
  - 'Graphiti 引擎把对话历史抽取成「实体—关系—实体」三元组，每条边记录 t_valid / t_invalid，世界变了旧边只标记失效、历史可回溯'
  - '三种检索融合：语义（embedding）+ 关键词（BM25 式）+ 图遍历（多跳），实测在 LongMemEval 上显著优于纯向量方案'
  - '与 Mem0 的差异：Mem0 走抽取-去重-更新的轻量路线成本低；Zep 走全量建图+时间版本的重路线可解释性强'
  - '选型切分点：需要时间推理选 Zep，只要跨会话记住用户选 Mem0'
status: published
---
