---
title: 'MemOS: A Memory OS for AI System'
type: paper
source: arxiv
url: https://arxiv.org/abs/2507.03724
date: 2025-07-03
tags: [memory-os, memory-scheduling, long-term-memory]
entities: [MemOS]
authors: ['Zhiyu Li 等', 'MemTensor Research']
summary: '把记忆当作操作系统里的「资源」来调度：MemCube 是容器，调度器按场景决定激活哪段记忆、何时固化、何时遗忘。'
bullets:
  - 'MemCube：记忆的最小调度单元，统一明文记忆、激活状态（KV Cache）与参数记忆三种形态，热记忆放 KV、温记忆放向量、冷记忆固化进参数'
  - '核心转变：从「怎么存」换到「什么时候让哪段记忆可用」，调度器按任务类型、时延预算与成本约束决策'
  - '与 Letta 对照：Letta 把记忆分层放主上下文与外部存储靠 Agent 自主换页；MemOS 强调跨形态统一调度并给出显式成本模型'
  - '自建记忆服务的价值：提供「记忆有形态、有温度、有成本」这套可讨论的抽象'
status: published
---
