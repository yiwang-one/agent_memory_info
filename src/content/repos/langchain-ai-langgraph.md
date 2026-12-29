---
title: "langchain-ai/langgraph — Build resilient agents."
type: repo
source: github
url: "https://github.com/langchain-ai/langgraph"
release_url: "https://github.com/langchain-ai/langgraph/releases/tag/checkpointpostgres%3D%3D3.3.1"
date: 2026-12-29
tags: ["checkpointing", "persistence", "thread-pruning", "state-management"]
entities: ["LangGraph", "LangGraph Checkpoint"]
summary: "langgraph 发布 checkpoint-postgres 3.3.1，核心新增是对使用 DeltaChannel 的线程执行清理（prune）的功能，为 Postgres 检查点存储补上线程级生命周期管理；同期合入 checkpoint 4.4.x 与 langgraph 1.3.6 等版本及依赖更新。该检查点层是 Agent 状态与对话历史的持久化基础，线程清理属于 Agent 记忆数据治理的实用机制。"
bullets: ["checkpoint-postgres 3.3.1 新增功能：对使用 DeltaChannel 的线程执行 prune 清理（PR #10351），在 Postgres 检查点存储中实现线程数据的生命周期管理。", "本次发布同期包含 checkpoint 4.4.0 至 4.4.2、checkpoint-conformance 0.0.3 与 langgraph 1.3.6 等相关版本更新，属于连锁发版。", "依赖维护包括 httpx2 升至 2.12.0、langsmith 升至 0.16.12 并在锁文件中移除 orjson。", "LangGraph 检查点是 Agent 状态与对话历史的持久化层，官方线程清理机制为长期运行 Agent 的存储膨胀治理提供了直接支持。"]
stars: 46969
lang: "Python"
version: "checkpointpostgres==3.3.1"
relevance: 7
selection: candidate
status: published
---
