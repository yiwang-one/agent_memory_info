---
title: 'letta-ai/letta — 有状态 Agent 与分层记忆'
type: repo
source: github
url: https://github.com/letta-ai/letta
date: 2026-11-30
tags: [agent-framework, memory-block, stateful]
entities: [Letta, MemGPT]
stars: 21000
lang: Python
version: v0.9.2
summary: '前身为 MemGPT。核心是 memory blocks（可编辑的记忆块）+ Agent 自主换页，把上下文管理交给 Agent 自己。'
bullets:
  - '长期记忆拆成若干 memory block（persona、human、repository 等），每块有容量上限，Agent 通过工具调用自行编辑实现「自编辑记忆」'
  - '与 Mem0 的区别：Mem0 是外挂记忆层，Agent 不感知结构；Letta 的记忆块就是提示词的一部分，可人工审查与修改，更易调试'
  - '需要长期稳定人设、记忆可人工干预的 Agent 优先选 Letta'
status: published
---
