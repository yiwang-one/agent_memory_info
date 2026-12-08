---
title: 'MemOS: A Memory OS for AI System'
type: paper
source: arxiv
url: https://arxiv.org/abs/2507.03724
date: 2025-07-03
tags: [memory-os, memory-scheduling, long-term-memory]
entities: [MemOS]
summary: '把记忆当作操作系统里的「资源」来调度：MemCube 是容器，调度器按场景决定激活哪段记忆、何时固化、何时遗忘。'
status: published
---

## MemCube

MemOS 提出 MemCube 作为记忆的最小调度单元，把明文记忆、激活状态（KV Cache）与参数记忆统一抽象。三种形态可以互相转换：热记忆放 KV，温记忆放向量库，冷记忆固化进参数。

## 调度而非存储

传统记忆系统的核心问题是「怎么存」，MemOS 把问题换成「什么时候让哪段记忆可用」。调度器会根据任务类型、时延预算与成本约束，决定是直接查缓存、检索向量，还是触发参数更新。

## 与 MemGPT 的对照

Letta（前 MemGPT）把记忆分层放进了主上下文与外部存储，靠 Agent 自主换页；MemOS 更强调**跨形态的统一调度**，并给出了显式的成本模型。两者可以视为同一问题的两种解法。

## 工程启示

如果团队要自建记忆服务，MemOS 的价值在于提供了一套可讨论的抽象：**记忆有形态、有温度、有成本**，而不是一个只会做相似度检索的向量库。
