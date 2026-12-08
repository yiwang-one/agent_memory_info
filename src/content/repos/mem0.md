---
title: 'mem0ai/mem0 — 面向 LLM 应用的开源记忆层'
type: repo
source: github
url: https://github.com/mem0ai/mem0
date: 2026-12-05
tags: [memory-layer, vector, open-source]
entities: [Mem0]
stars: 38200
lang: Python
version: v1.4.2
summary: '最流行的 Agent 记忆库之一：抽取事实、去重合并、向量检索，提供 Python/TS SDK 与托管服务。'
bullets:
  - 'v1.4.2 新增多租户隔离与图结构索引实验支持'
  - 'add 时由 LLM 抽取事实并与既有记忆比对，决定新增、更新或删除；search 走向量检索返回相关记忆'
  - '适合场景：客服、陪伴类应用的跨会话用户偏好记忆；快速验证记忆价值而不自建图谱'
  - '注意：抽取质量强依赖所用模型，小模型上易过度合并丢细节，生产建议配较强摘要模型'
status: published
---
