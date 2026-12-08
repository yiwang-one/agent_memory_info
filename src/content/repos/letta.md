---
title: 'letta-ai/letta — 有状态 Agent 与分层记忆'
type: repo
source: github
url: https://github.com/letta-ai/letta
date: 2026-11-30
tags: [agent-framework, memory-block, stateful]
entities: [Letta, MemGPT]
summary: '前身为 MemGPT。核心是 memory blocks（可编辑的记忆块）+ Agent 自主换页，把上下文管理交给 Agent 自己。'
status: published
---

## 核心概念

Letta 把长期记忆拆成若干 **memory block**（如 `persona`、`human`、`repository`），每块都有容量上限。Agent 可以通过工具调用自行编辑这些块，实现「自编辑记忆」。

## 与 Mem0 的区别

Mem0 是「外挂记忆层」，Agent 不感知记忆结构；Letta 是「Agent 自己管理记忆」，记忆块就是提示词的一部分。前者接入快，后者可控性强。

## 何时选它

如果你的 Agent 需要长期保持稳定人设、且希望记忆可人工审查与修改，Letta 的 memory block 模型比黑盒向量库更容易调试。
