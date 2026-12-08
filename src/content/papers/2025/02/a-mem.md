---
title: 'A-MEM: Agentic Memory for LLM Agents'
type: paper
source: arxiv
url: https://arxiv.org/abs/2502.12110
date: 2025-02-17
tags: [agentic-memory, zettelkasten, memory-organization]
entities: [A-Mem]
summary: '把 Zettelkasten 笔记法搬进 Agent：每条记忆是一张卡片，由 Agent 自己决定何时建卡、如何连线、何时合并。'
status: published
---

## 卡片式记忆

A-MEM 不维护一张扁平的记忆表，而是把每条记忆组织成结构化卡片，包含：

- 时间戳、来源、内容摘要
- 关键词与标签（由 LLM 生成）
- 链接：指向其他相关卡片

## Agentic 的含义

传统 RAG 的记忆是被动的：写入时切分，查询时召回。A-MEM 让 Agent 主动参与——新记忆进来时，Agent 会判断它和哪些旧卡片相关、是否需要更新旧卡片的链接，甚至是否该合并两张卡。

## 效果

在 LoCoMo 等长对话基准上，A-MEM 的检索命中率与答案质量都优于扁平向量记忆，代价是每次写入多一次 LLM 调用。

## 值得借鉴的一点

「记忆的组织方式应该是 Agent 自己的决定，而不是预先写死的 schema」——这句话基本定义了 2025 年之后 agentic memory 这条支线的方向。
