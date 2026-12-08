---
title: "letta-ai/letta — Platform for stateful agents: AI with advanced memory that c"
type: repo
source: github
url: "https://github.com/letta-ai/letta"
date: 2026-05-14
tags: [stateful-agents, long-term-memory, memory-blocks, agent-framework]
entities: [Letta]
summary: Letta（前身 MemGPT）是面向有状态 Agent 的开源平台，核心价值在于提供了一套可落地的 Agent 记忆架构：通过上下文内记忆块、档案记忆与回忆记忆的分层设计，让 Agent 能跨会话持久化并自我编辑记忆。跟踪 0.16.8 等版本的迭代，可直接观察生产级记忆 API 与记忆管理机制的演进方向。
bullets: [Letta 采用分层记忆架构：core memory 是 Agent 可通过工具自我编辑的上下文记忆块，archival memory 提供向量库长期存储，recall memory 负责对话历史检索，是 MemGPT 论文思想的工程化实现。, 平台支持多个 Agent 共享同一组记忆块，并提供 sleep-time 后台 Agent 在空闲时整理和更新记忆，把记忆管理从主对话循环中解耦出来。, Agent 状态持久化在数据库中而非单次会话内，配合 Python/TypeScript SDK，可直接在真实多轮任务中部署和评测记忆机制。, 0.16.8 属于常规版本迭代，其 release 日志可用于跟踪记忆块 API、消息管理与 Agent 持久化等核心记忆功能在实际生产中的演进节奏。]
stars: 25683
version: 0.16.8
status: published
---
