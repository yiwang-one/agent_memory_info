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
  summary: z.string().default(''),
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
