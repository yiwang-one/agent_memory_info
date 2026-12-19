---
title: volcengine/OpenViking — 面向 Agent 的上下文数据库
type: repo
source: github
url: "https://github.com/volcengine/OpenViking"
date: 2026-12-07
tags: ["agent-memory", "memory-architecture", "self-evolving", "context-database"]
entities: ["OpenViking"]
summary: "把 Agent 的记忆、资源与技能统一成 viking:// 虚拟文件系统，用\"文件系统范式\"替代扁平向量库：条目按 L0 摘要、L1 概览、L2 全文三层落盘，检索走目录递归定位配合语义搜索，并保留可回看的检索轨迹。"
bullets: ["核心是文件系统范式：memory / resources / skills 都有确定性的 viking:// 路径，Agent 用 ls、find、grep 这类从训练数据里见过的操作访问上下文，避免向量检索的黑盒与不可控召回。", "每条内容写入时处理成 L0 摘要、L1 概览、L2 全文三层，读取时按需逐层下钻，只把当前任务真正需要的细节送进上下文，这是它压低 token 成本的主要机制。", "会话结束后自动从用户反馈、工具结果与资源引用中抽取长期记忆，写回 user / agent 目录，让记忆随使用自我演化，而不是只保留对话历史。", "官方 DolphinBench 评测（Hermes Agent 0.21.0 + GPT 5.6 Luna，600 个办公任务）：通过 475 个（79.2%，中位 33.6 秒），高于 Mem0 的 424 个与 Agent 内置记忆的 394 个。"]
stars: 43663
lang: Python
version: v0.5.8
status: published
---
