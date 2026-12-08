---
title: 'HippoRAG: Neurobiologically Inspired Long-Term Memory for Large Language Models'
type: paper
source: arxiv
url: https://arxiv.org/abs/2405.14831
date: 2024-05-23
tags: [long-term-memory, retrieval, knowledge-graph]
entities: [HippoRAG]
summary: '把海马体的「索引理论」搬进检索：用知识图谱做索引、Personalized PageRank 做召回，多跳问答上比向量检索强一个量级。'
status: published
---

## 核心类比

人脑并非把所有记忆都存成「可检索的向量」，而是用海马体形成索引，再由新皮层存内容。HippoRAG 据此把检索拆成两步：

1. 离线用 LLM 从语料中抽取三元组，构建开放式知识图谱（相当于海马索引）。
2. 在线查询时先用 LLM 抽取查询中的关键节点作为「种子」，再在图上跑 Personalized PageRank，让激活沿边扩散。

## 为什么比纯向量强

向量检索只能召回「语义相近」的片段，遇到需要跨文档串联的问题就会失效。PPR 的扩散机制天然支持多跳——种子节点激活邻居，邻居再激活邻居，最终把间接相关的证据一起捞回来。

## 工程取舍

代价是图谱构建成本高、实体消歧困难，且图会随语料膨胀。后续 HippoRAG 2 引入「节点 + 边」双重检索与更强的消歧，进一步缩小了与「检索 + 重排」方案的差距。

## 对我们的意义

如果团队后续要做知识图谱，HippoRAG 提供了最直接的落地路径：**抽取 → 建图 → PPR 召回 → 重排**，每一步都有开源实现可参考。
