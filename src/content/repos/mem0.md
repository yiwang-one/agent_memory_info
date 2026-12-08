---
title: 'mem0ai/mem0 — 面向 LLM 应用的开源记忆层'
type: repo
source: github
url: https://github.com/mem0ai/mem0
date: 2026-12-05
tags: [memory-layer, vector, open-source]
entities: [Mem0]
summary: '最流行的 Agent 记忆库之一：抽取事实、去重合并、向量检索，提供 Python/TS SDK 与托管服务。'
status: published
---

## 定位

Mem0 把「记住用户」这件事封装成一层 API：`add` 时由 LLM 抽取事实并与既有记忆比对，决定新增、更新还是删除；`search` 时走向量检索返回相关记忆。

## 适合的场景

- 客服、陪伴类应用，需要跨会话记住用户偏好。
- 团队想快速验证记忆价值，不想自建图谱与调度。

## 注意事项

抽取质量强依赖所用模型，小模型上容易出现「过度合并」导致细节丢失。生产建议开启 `infer=true` 并配合较强的摘要模型。
