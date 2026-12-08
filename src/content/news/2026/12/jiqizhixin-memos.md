---
title: 'MemOS 发布 1.0：把记忆调度做成可观测的服务'
type: news
source: rss
url: https://www.jiqizhixin.com/2026/12/memos-1-0
date: 2026-12-06
tags: [industry-news, memory-os, release]
entities: [MemOS]
summary: 'MemOS 1.0 把 MemCube 的调度过程暴露成指标，支持按任务动态切换记忆形态，并新增了离线固化任务。'
status: published
---

## 更新要点

- 新增调度面板：可以按任务查看每类记忆的命中率、时延与 token 成本。
- 支持通过 API 触发「记忆固化」，把高频访问的向量记忆蒸馏进小模型参数。
- 与主流 Agent 框架（LangGraph、Letta）提供适配器，接入成本进一步降低。

## 为什么值得注意

在此之前，记忆系统的调优基本靠黑盒试错。把调度过程指标化，意味着团队可以像优化缓存一样优化记忆——这是记忆从「功能」变成「基础设施」的标志。

## 待观察

固化后的参数记忆如何回滚、多租户下如何隔离，官方文档尚未给出完整方案，生产采用前需要自行验证。
