---
title: getzep/graphiti — Build Real-Time Knowledge Graphs for AI Agents
type: repo
source: github
url: "https://github.com/getzep/graphiti"
date: 2026-11-24
tags: [knowledge-graph, agent-memory, temporal, retrieval]
entities: [Graphiti, Zep, Neo4j, FalkorDB]
summary: Graphiti 是 Zep 开源的面向 AI Agent 的实时知识图谱记忆框架，v0.32.1 的持续迭代巩固了其作为动态记忆层的定位。它将对话与事件增量写入时序知识图谱，用时间戳标记事实有效期，并通过混合检索召回，为 Agent 长期记忆提供了区别于静态 RAG 的架构范式，是记忆研究的代表性工程参考。
bullets: [Graphiti 将 Agent 的对话与事件以增量方式写入时序知识图谱，每条边附带 valid_at/invalid_at 等时间元数据，事实变化时标记失效而非删除，无需全量重建图谱即可实时更新。, 检索采用混合策略，融合 BM25 全文关键词、向量语义与图结构遍历三种搜索，兼顾精确匹配与多跳关联召回，适合上下文丰富的 Agent 记忆查询。, 该项目是 Zep 商用记忆产品底层的开源实现，包含实体抽取、社区总结、时间感知等完整记忆管理机制，可直接用于构建 Agent 的长期情景与语义记忆。, 框架基于 Neo4j、FalkorDB 等图数据库构建，支持用 LLM 自动抽取实体与关系，降低了在工程中落地知识图谱型记忆系统的门槛。]
stars: 33394
lang: Python
version: v0.32.1
status: published
---
