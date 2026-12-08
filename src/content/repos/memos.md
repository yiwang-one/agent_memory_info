---
title: 'MemTensor/MemOS — 记忆操作系统'
type: repo
source: github
url: https://github.com/MemTensor/MemOS
date: 2026-12-03
tags: [memory-os, memory-scheduling, open-source]
entities: [MemOS]
summary: 'MemOS 论文的官方实现，提供 MemCube 抽象、记忆调度与多种记忆形态的转换能力。'
status: published
---

## 仓库结构

- `memos/api`：记忆读写与调度接口
- `memos/memories`：文本、激活（KV）、参数三种记忆形态的实现
- `examples`：与 LangGraph、Letta 等框架的接入示例

## 上手建议

先跑 `examples/quickstart`，感受一次「记忆在 KV 与向量之间迁移」的过程，再决定是否引入调度层。团队内如果要复现论文结论，建议先用小模型把成本压下来。
