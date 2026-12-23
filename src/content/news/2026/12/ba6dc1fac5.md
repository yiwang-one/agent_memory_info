---
title: volcengine/OpenViking 合入 33 个 commit
type: news
source: github
url: "https://github.com/volcengine/OpenViking/commit/887bc79b0deeab3191d61a247f128643d3fd4711"
date: 2026-12-23
source_name: GitHub
tags: ["memory-infrastructure", "multimodal-memory", "vector-retrieval", "pgvector"]
entities: ["OpenViking", "pgvector", "MCP"]
summary: OpenViking 这批 33 个 commit 集中于 Agent 记忆基础设施的工程化打磨：新增用户记忆桶内的多模态图像存储，下线旧版 /api/v1/search/recall 检索接口，并对 pgvector 检索层做 psycopg 3 异步连接池与稀疏倒排写入优化。对记忆系统开发者的价值在于可借鉴其记忆分桶、多模态记忆落地与检索性能调优的生产级实践。
bullets: ["#9732 将多模态记忆图像直接存入用户记忆桶，说明该项目已支持图像类记忆的原生存储与按用户分桶管理。", "#9810 正式下线已弃用的 /api/v1/search/recall 接口及插件调用，检索路径收敛到新接口，依赖旧接口的集成方必须迁移。", "两条 pgvector 优化 commit（#9778/#9795）改用 psycopg 3 异步连接池与原生异步读取，并优化稀疏倒排（sparse postings）写入路径，直接提升记忆检索的读写吞吐。", "其余改动偏运维性能：UsageAudit 攒批裁剪、Tasks/Watches 高频 SQL 路径优化、收敛 Skills/MCP 链路冗余文件 I/O，反映高并发记忆平台的运行面治理。"]
status: published
---
