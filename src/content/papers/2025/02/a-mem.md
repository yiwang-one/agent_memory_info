---
title: 'A-MEM: Agentic Memory for LLM Agents'
type: paper
source: arxiv
url: https://arxiv.org/abs/2502.12110
date: 2025-02-17
tags: [agentic-memory, zettelkasten, memory-organization]
entities: [A-Mem]
authors: ['Wu 等团队']
summary: '把 Zettelkasten 笔记法搬进 Agent：每条记忆是一张卡片，由 Agent 自己决定何时建卡、如何连线、何时合并。'
bullets:
  - '卡片式记忆：每条记忆是结构化卡片，含时间戳、来源、摘要、LLM 生成的关键词标签、指向相关卡片的链接'
  - 'Agentic 含义：新记忆进来时 Agent 主动判断与哪些旧卡相关、是否更新旧卡链接、是否合并，而不是被动切分+召回'
  - '效果：LoCoMo 等长对话基准上检索命中率与答案质量优于扁平向量记忆，代价是每次写入多一次 LLM 调用'
  - '定义了 2025 年后 agentic memory 支线：记忆的组织方式应该是 Agent 自己的决定'
status: published
---
