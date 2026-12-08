---
title: mem0ai/mem0 — The Memory Layer for AI Agents - Drop-in memory infrastructu
type: repo
source: github
url: "https://github.com/mem0ai/mem0"
date: 2026-09-25
tags: [agent-memory, memory-layer, long-term-memory, graph-memory]
entities: [Mem0, Neo4j, Qdrant, LOCOMO]
summary: Mem0 是面向 AI Agent 的即插即用记忆层基础设施，本次 v2.2.1 为补丁版本。其核心价值在于提供可复用的开源长期记忆方案：通过抽取—整合流水线持续维护用户事实与偏好，并支持向量与图记忆后端，是 Agent 记忆架构研究中常被对比和复用的代表性系统。
bullets: [Mem0 采用“抽取—整合”两阶段流水线：LLM 先从对话中提取候选记忆，再执行 ADD/UPDATE/DELETE/NOOP 操作完成去重与更新，保证跨会话长期记忆的一致性。, 项目在 LOCOMO 基准上报告相比 OpenAI 内置记忆提升约 26% 的准确率，同时减少约 90% 的 token 消耗和 91% 的延迟，强调记忆压缩对成本与速度的价值。, 除向量记忆外，Mem0 还提供基于 Neo4j 的图记忆（Graph Memory），用实体关系增强多跳检索与个性化召回，支持 Qdrant 等多种向量库后端。, v2.2.1 属于补丁级发布，主要包含缺陷修复与依赖更新，不改变其核心记忆管理架构，适合现有用户原地升级。]
stars: 70214
lang: Python
version: v2.2.1
status: published
---
