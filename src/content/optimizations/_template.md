---
# ── 优化点模板 ──────────────────────────────────────────────
# 用法：复制本文件为 <仓库>-<主题>.md（如 mem0-batch-search.md），
# 把下面内容替换成真实数据，最后把 status 改成 published。
# draft 状态的条目不会出现在站点任何页面。
# ───────────────────────────────────────────────────────────
title: "一句话说明优化了什么 + 主要收益（例：Mem0 检索批量化，p95 延迟降低 42%）"
type: optimization
# 被优化的开源仓库：owner/name（也接受完整 GitHub URL）
repo: mem0ai/mem0
date: 2026-12-21
tags: ["retrieval", "latency"]
entities: ["Mem0"]
# 列表卡片和详情页顶部的 1~2 句摘要：改了什么、怎么验证、优化了多少
summary: "把 Mem0 的逐条向量检索改成批量查询并复用连接，p95 检索延迟从 128 ms 降到 74 ms（−42%），吞吐从 7.8 提升到 13.5 QPS。"
# 在源码的哪些分支上做的优化（必填，至少 1 个）
# 可只写分支名，也可写 { name, note, url }
branches:
  - name: opt/batch-search
    note: "基于 v2.2.1 切出，本地已合入 main"
    url: "https://github.com/lze-coding/mem0/tree/opt/batch-search"
# PR 信息（必填；还没提 PR 时写 status: local）
pr:
  url: "https://github.com/mem0ai/mem0/pull/1234"
  number: 1234
  status: open        # open | merged | draft | closed | local
  note: "已提交上游，等待 review"
# 机器环境（必填）：键值列表，或直接写一段文字
environment:
  - label: CPU
    value: "AMD Ryzen 9 7950X (16C/32T)"
  - label: GPU
    value: "NVIDIA RTX 4090 24GB"
  - label: 内存
    value: "64 GB DDR5"
  - label: 系统
    value: "Ubuntu 24.04 (Linux 6.8)"
  - label: 运行时
    value: "Python 3.12 / CUDA 12.4 / PyTorch 2.5"
# 性能验证（必填）
verification:
  # 怎么验证的：数据集 / 查询条数 / warmup / 重复次数 / 统计口径（p50、p95、均值）
  method: "LoCoMo 对话集上取 200 条查询，warmup 20 条后重复 5 轮，取全部请求的 p95 与平均 QPS；优化前后使用同一份向量索引与同一台机器。"
  # 优化了多少：每条给出优化前 → 优化后
  metrics:
    - name: "p95 检索延迟"
      before: "128 ms"
      after: "74 ms"
      delta: "−42%"
    - name: "吞吐 QPS"
      before: "7.8"
      after: "13.5"
      delta: "+73%"
    - name: "召回率@10"
      before: "91.2%"
      after: "91.2%"
      delta: "持平"
      note: "只改检索路径，不影响召回"
  # 结论、代价与适用条件
  conclusion: "收益主要来自批量查询减少的往返次数与连接复用；只对批量/并发查询有效，单条查询延迟基本不变。回退方式：把 search 里的 batching 开关关闭即可。"
status: draft        # 填完改成 published
---

## 问题定位

（基线版本是什么、瓶颈在哪、怎么发现的——profiling / trace / 日志）

## 改动内容

（改了哪些文件或模块、核心思路、关键代码或配置）

## 风险与回退

（可能的影响面、怎么回退）

## 复现

（如何复现验证结果，命令与脚本）
