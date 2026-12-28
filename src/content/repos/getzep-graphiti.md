---
title: getzep/graphiti — Build Real-Time Knowledge Graphs for AI Agents
type: repo
source: github
url: "https://github.com/getzep/graphiti"
date: 2026-12-27
tags: ["agent-memory", "knowledge-graph", "mcp", "temporal-memory"]
entities: ["Graphiti", "Zep", "Model Context Protocol", "Neo4j"]
summary: Zep 开源的 Graphiti 发布 MCP Server v2.0.0，把其实时时序知识图谱封装为标准化 MCP 工具，供 Claude、Cursor 等客户端直接调用，使 Agent 拥有可增量更新、可追踪事实失效的长期记忆。该发布验证了『动态知识图谱 + 混合检索』作为 Agent 记忆后端的工程可行性，是时序记忆架构的重要开源参考实现。
bullets: ["Graphiti 采用双时间轴模型为图谱中的事实记录有效期，能自动区分『曾经为真、现已失效』的信息，克服了静态 RAG 无法处理知识过时的问题。", "新对话与事实可实时增量并入图谱而无需离线重建，并结合语义、关键词与图遍历的混合检索，官方称记忆操作可达到亚秒级延迟。", "MCP v2.0.0 暴露 add_memory、search_nodes、search_facts 等标准工具，并通过 group_id 机制支持多用户、多 Agent 的记忆隔离。", "项目与 Zep 记忆服务同源，可运行在 Neo4j、FalkorDB 等图数据库之上，并利用社区检测生成实体的高层摘要，便于长程对话中的概念级回忆。"]
stars: 33975
lang: Python
version: mcp-v2.0.0
status: published
---
