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

export const collections = { papers, news, repos };
