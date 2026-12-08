---
title: 'lang-ai/lang-graph — 图式 Agent 编排与持久化'
type: repo
source: github
url: https://github.com/lang-ai/lang-graph
date: 2026-11-22
tags: [agent-framework, checkpoint, stateful]
entities: [LangGraph]
summary: '用图（节点 + 边）描述 Agent 流程，checkpointer 提供线程级持久化，是当前最主流的 Agent 编排底座之一。'
status: published
---

## 与记忆的关系

LangGraph 本身不是记忆系统，但它的 **checkpointer** 把每个线程的状态落盘，天然构成了「短期记忆」。长期记忆需要外接 Mem0 / Letta / Zep 等方案，官方在 `langgraph` 生态中提供了 memory store 抽象。

## 选型建议

- 需要复杂流程控制、人在环、断点续跑 → LangGraph。
- 只需要「记住用户」→ 直接用 Mem0 这类记忆层，不必引入编排框架。
- 两者可以叠加：LangGraph 管流程，记忆层管跨会话上下文。
