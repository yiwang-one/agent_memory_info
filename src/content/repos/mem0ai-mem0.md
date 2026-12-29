---
title: "mem0ai/mem0 — The Memory Layer for AI Agents - Drop-in memory infrastructu"
type: repo
headline: "Mem0 TS v3.3.1 修复跨提供商配置与 Turbopuffer 检索缺陷"
reason: "过滤器静默丢弃与相似度映射反转会使记忆检索结果失真，配置误注入会让非 OpenAI 模型指向 OpenAI。内容为维护者自报的发布说明，无独立实测，仅限 TypeScript SDK。"
audience: "使用 Mem0 TS SDK 搭配 DeepSeek/xAI 或 Turbopuffer 的工程师"
action: "若以 Turbopuffer 作向量库或接非 OpenAI LLM，可升级到 ts-v3.3.1 并回归验证生产环境的元数据过滤与检索排序；新 \"*\" 语义、数组按 in 处理及抛错行为可能改变既有查询结果；Python 版用户需先确认是否有对应修复。"
source: github
url: "https://github.com/mem0ai/mem0"
release_url: "https://github.com/mem0ai/mem0/releases/tag/ts-v3.3.1"
date: 2026-09-25
tags: ["mem0", "vector-store", "memory-retrieval", "bug-fix"]
entities: ["Mem0", "Turbopuffer", "DeepSeek"]
summary: "Mem0 TypeScript SDK v3.3.1 为缺陷修复版本：修复 OSS ConfigManager 向 DeepSeek、xAI 等非 OpenAI 提供商错误注入 OpenAI 默认 baseURL 与 model，以及 Turbopuffer 向量库过滤器静默丢弃 eq/in/nin 等算子和 euclidean_squared 相似度映射反转的问题。三处修复直接关系记忆写入配置与检索排序正确性。"
bullets: ["OSS 配置修复：ConfigManager 的 OpenAI 默认 baseURL/model 现在只作用于 openai 和 openai_structured，DeepSeek、xAI 等未显式配置的提供商回退到自身默认值与环境变量（如 DEEPSEEK_API_BASE），不再误指向 OpenAI 端点和模型（#7350）。", "Turbopuffer 过滤器修复：此前仅解析 gt/gte/lt/lte 范围算子，eq、ne、in、nin 被静默丢弃；本版本全部算子生效，\"*\" 匹配一切，数组值按 in 处理，不支持的算子直接抛错（#6578）。", "Turbopuffer 相似度修复：euclidean_squared 的距离转相似度公式由 1-distance 改为 1/(1+distance)，旧公式在平方距离大于 1 时变为负数并导致检索排序反转（#6580）。"]
stars: 71134
lang: "Python"
version: "ts-v3.3.1"
relevance: 8
selection: published
status: published
---
