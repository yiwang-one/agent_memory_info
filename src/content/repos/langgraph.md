---
title: 'lang-ai/lang-graph — 图式 Agent 编排与持久化'
type: repo
source: github
url: https://github.com/lang-ai/lang-graph
date: 2026-11-22
tags: [agent-framework, checkpoint, stateful]
entities: [LangGraph]
stars: 15800
lang: TypeScript
version: v1.2.1
summary: '用图（节点 + 边）描述 Agent 流程，checkpointer 提供线程级持久化，是当前最主流的 Agent 编排底座之一。'
bullets:
  - 'checkpointer 把每个线程的状态落盘，天然构成「短期记忆」；长期记忆外接 Mem0 / Letta / Zep，官方提供 memory store 抽象'
  - '选型：复杂流程控制、人在环、断点续跑选 LangGraph；只要「记住用户」直接用记忆层即可，两者可叠加'
  - '适合与记忆层组合：LangGraph 管流程，记忆层管跨会话上下文'
status: published
---
