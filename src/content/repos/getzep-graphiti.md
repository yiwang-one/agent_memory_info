---
title: getzep/graphiti — Build Real-Time Knowledge Graphs for AI Agents
type: repo
source: github
url: "https://github.com/getzep/graphiti"
date: 2026-12-09
tags: [knowledge-graph, agent-memory, temporal-graph, retrieval]
entities: [Graphiti, Zep, Neo4j, GraphRAG]
summary: Graphiti 发布 1.0 候选版，是 Zep 开源的 Agent 记忆引擎，通过构建实时演化的时序知识图谱管理长期记忆。相比静态 GraphRAG，它支持增量更新与时间感知的事实失效，混合语义、关键词与图遍历检索，是记忆工程化落地的代表性实现。
bullets: [Graphiti 用时序知识图谱建模 Agent 记忆，在边上标注 valid_at/invalid_at 时间戳，自动处理事实失效与矛盾信息，保留历史轨迹而非简单覆盖。, 检索采用语义相似度、BM25 关键词与图遍历三路混合搜索，写入时增量更新图谱，无需像 GraphRAG 那样对全量语料离线重算。, v1.0.0rc1 标志 API 趋于稳定，底层支持 Neo4j 等图数据库，是 Zep 商业长期记忆服务的核心引擎，可直接复用为自建 Agent 记忆层。]
stars: 33436
lang: Python
version: v1.0.0rc1
status: published
---
