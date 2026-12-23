import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

const baseSchema = z.object({
  title: z.string(),
  type: z.enum(['paper', 'news', 'repo']),
  source: z.enum(['arxiv', 'github', 'rss']),
  url: z.string().url(),
  date: z.coerce.date(),
  tags: z.array(z.string()).default([]),
  entities: z.array(z.string()).default([]),
  /** 一段式中文摘要，展示在卡片与详情页摘要块 */
  summary: z.string().default(''),
  /** 详情页要点列表，2~4 条，由采集流水线的 LLM 生成 */
  bullets: z.array(z.string()).default([]),
  /** 论文作者 */
  authors: z.array(z.string()).optional(),
  /** 仓库 star 数 */
  stars: z.number().optional(),
  /** 仓库主语言 */
  lang: z.string().optional(),
  /** 仓库最新版本号 */
  version: z.string().optional(),
  /** 来源显示名（如「机器之心」），arXiv / GitHub 有默认值 */
  source_name: z.string().optional(),
  /** draft 条目不会出现在站点任何位置，仅存在于仓库中 */
  status: z.enum(['draft', 'published']).default('draft'),
});

const papers = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/papers' }),
  schema: baseSchema.extend({ type: z.literal('paper') }),
});

const news = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/news' }),
  schema: baseSchema.extend({ type: z.literal('news') }),
});

const repos = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/repos' }),
  schema: baseSchema.extend({ type: z.literal('repo') }),
});

const study = defineCollection({
  loader: glob({ pattern: '{guides,concepts,topics}/*.md', base: './src/content/study' }),
  schema: z.object({
    status: z.enum(['draft', 'published']).default('draft'),
    title: z.string().trim().min(1),
    summary: z.string().trim().min(1),
    url: z.string().url().startsWith('https://'),
    paper: z.string().optional(),
    scope: z.enum(['abstract', 'full']).optional(),
    level: z.enum(['入门', '进阶', '研究']).default('进阶'),
    minutes: z.number().int().positive().optional(),
    concepts: z.array(z.string()).default([]),
    question: z.string().trim().min(1),
    answer: z.string().trim().min(1),
  }),
});

/** 源码分支：可以只写分支名，也可以写 { name, note, url } */
const branchSchema = z.union([
  z.string(),
  z.object({
    name: z.string(),
    note: z.string().optional(),
    url: z.string().url().optional(),
  }),
]);

/** 优化点：本地合入记忆开源仓库的优化记录 */
const optimizationSchema = z.object({
  title: z.string(),
  type: z.literal('optimization'),
  /** 被优化的开源仓库，owner/name 形式（也接受完整 URL） */
  repo: z.string(),
  date: z.coerce.date(),
  tags: z.array(z.string()).default([]),
  entities: z.array(z.string()).default([]),
  summary: z.string().default(''),
  /** 在源码的哪些分支上做的优化（至少 1 个） */
  branches: z.array(branchSchema).min(1),
  /** 对应 PR；本地优化还没提 PR 时 status 填 local */
  pr: z.object({
    url: z.string().url().optional(),
    number: z.union([z.number(), z.string()]).optional(),
    status: z.enum(['open', 'merged', 'draft', 'closed', 'local']).default('local'),
    note: z.string().optional(),
  }),
  /** 机器环境：键值列表，或一段文字 */
  environment: z.union([
    z.array(z.object({ label: z.string(), value: z.coerce.string() })),
    z.string(),
  ]),
  /** 性能验证：怎么验证的 + 优化前后指标 */
  verification: z.object({
    method: z.string(),
    metrics: z
      .array(
        z.object({
          name: z.string(),
          before: z.coerce.string(),
          after: z.coerce.string(),
          delta: z.string().optional(),
          note: z.string().optional(),
        }),
      )
      .default([]),
    conclusion: z.string().optional(),
  }),
  status: z.enum(['draft', 'published']).default('draft'),
});

const optimizations = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/optimizations' }),
  schema: optimizationSchema,
});

export const collections = { papers, news, repos, study, optimizations };
