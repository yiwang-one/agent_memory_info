---
title: 'HippoRAG: Neurobiologically Inspired Long-Term Memory for Large Language Models'
type: paper
source: arxiv
url: https://arxiv.org/abs/2405.14831
date: 2024-05-23
tags: [long-term-memory, retrieval, knowledge-graph]
entities: [HippoRAG]
authors: ['Bernal Jiménez Gutiérrez 等', 'Ohio State University']
summary: '把海马体的「索引理论」搬进检索：用知识图谱做索引、Personalized PageRank 做召回，多跳问答上比向量检索强一个量级。'
bullets:
  - '两步架构：离线用 LLM 抽取三元组构建开放式知识图谱（相当于海马索引），在线抽取查询关键节点作种子后在图上跑 Personalized PageRank'
  - 'PPR 的扩散机制天然支持多跳——种子激活邻居、邻居再激活邻居，把间接相关的证据一起捞回来，纯向量检索做不到'
  - '代价：图谱构建成本高、实体消歧困难，图会随语料膨胀；HippoRAG 2 引入节点+边双重检索进一步消歧'
  - '团队知识图谱落地最直接路径：抽取 → 建图 → PPR 召回 → 重排，每步都有开源实现'
status: published
---
