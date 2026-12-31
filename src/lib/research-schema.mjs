// 仅检查 Trae 的文件结构、引用与时间边界。选题、正文、分类与次序保持原样。
import { z } from 'zod';

export const serviceSlugs = /** @type {const} */ ([
  'mem0', 'memos', 'openviking', 'tdb-memory', 'zep', 'letta', 'hindsight', 'supermemory',
]);
export const subjectIds = /** @type {const} */ (['R01', 'R02', 'R03', 'R04', 'R05', 'R06', 'R07', 'R08']);
const service = z.enum(serviceSlugs);
const subject = z.enum(subjectIds);
const day = z.string().date('需要有效的 YYYY-MM-DD 日期');
const date = day.refine(value => value <= new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10),
  '核验日不能晚于北京时间今天');
const id = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, '标识应为小写英文、数字和中划线');
const text = z.string().regex(/\S/, '缺少正文');
const url = z.string().refine(value => {
  if (!/^https:\/\/[^/\s\\][^\s\\]*$/i.test(value) || !URL.canParse(value)) return false;
  const link = new URL(value);
  const host = link.hostname.replace(/\.$/, '');
  if (link.username || link.password || !host.includes('.') || /(^|\.)(localhost|local|internal)$|^[\d.]+$/.test(host)) return false;
  if (host.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return false;
  const secret = /^(api[_-]?key|(?:access[_-]?|private[_-]?)?token|authorization|password|client_secret|x-amz-signature)$/i;
  return !Array.from(link.searchParams.keys()).some(key => secret.test(key));
}, '证据必须使用不含凭据的公开 HTTPS 域名');
const optionalUrl = z.union([z.literal(''), url]);
const source = z.strictObject({ label: text, url });

/** @param {z.RefinementCtx} ctx @param {string[]} values @param {string} [list] @param {string} [field] */
function unique(ctx, values, list, field) {
  const seen = new Set();
  values.forEach((value, i) => {
    if (seen.has(value)) {
      const path = list && field ? [list, i, field] : [i];
      ctx.addIssue({ code: 'custom', path, message: '条目重复' });
    }
    if (value) seen.add(value);
  });
}
const serviceRefs = z.array(service).min(1).superRefine((refs, ctx) => unique(ctx, refs));
const paperRefs = z.array(id).min(1).superRefine((refs, ctx) => unique(ctx, refs));

const adoption = source.extend({
  agent: text, agentSlug: z.union([z.literal(''), id]),
  level: z.enum(['生产使用', '默认内置', '官方可选', '第三方插件', '示例适配']),
  use: text, scale: text.refine(value => value === value.trim(), '规模字段首尾不能有空白'), scaleUrl: optionalUrl,
}).superRefine((item, ctx) => {
  if ((item.scale === '未披露') !== (item.scaleUrl === '')) {
    ctx.addIssue({ code: 'custom', path: ['scaleUrl'], message: '规模未披露时留空，披露时必须提供直接来源' });
  }
  const dated = /\b(?:19|20)\d{2}\b/.test(item.scale);
  const quantity = /\d[\d,.]*\s*(?:万|亿|千|百|[KMB])?\s*(?:家|次|人|户|条|台|套|个|名|笔|份|位|用户|客户|账号|账户|租户|实例|调用|会话|请求|部署|记忆|QPS|RPS)/i;
  if (item.scaleUrl && (!dated || !quantity.test(item.scale))) {
    ctx.addIssue({ code: 'custom', path: ['scale'], message: '接入规模需要时间和带单位的用量，收益或基准百分比请分列，未披露时仅填未披露' });
  }
});

export const serviceSchema = z.strictObject({
  slug: service, name: text, vendor: text, date, kind: z.enum(['开源与托管', '开源', '托管', '待核实']),
  intro: text, verdict: text, yesterday: text, month: text,
  architecture: z.array(source.extend({ stage: text, text })).min(3),
  adoptions: z.array(adoption),
  metrics: z.array(source.extend({
    type: z.enum(['产品规模', '开发者关注', '基准测试', '商业披露']), value: text, scope: text,
  })).min(1),
  business: text,
  opportunities: z.array(z.strictObject({ title: text, hypothesis: text, test: text })).min(2),
  sources: z.array(source).min(2), limits: text,
}).superRefine((doc, ctx) => {
  unique(ctx, doc.architecture.map(item => item.stage.trim()), 'architecture', 'stage');
  unique(ctx, doc.adoptions.map(item => item.agent.trim().toLowerCase()), 'adoptions', 'agent');
  unique(ctx, doc.adoptions.map(item => item.agentSlug), 'adoptions', 'agentSlug');
  unique(ctx, doc.sources.map(item => item.url), 'sources', 'url');
});

const report = { date, title: text, summary: text, coverage: text, yesterday: text };
export const servicesSchema = z.strictObject({
  ...report, month: text,
  signals: z.array(source.extend({ title: text, text, services: serviceRefs })).min(3).max(5),
  bets: z.array(z.strictObject({
    title: text, buyer: text, workload: text, test: text, stop: text, services: serviceRefs,
  })).min(3).max(5),
  watch: z.array(source.extend({ name: text, reason: text })),
});

// 仅接受论文库中的相对键，防止绝对路径、父级目录和重复扩展名。
const key = z.string().regex(/^\d{4}\/(?:0[1-9]|1[0-2])\/[\w-][\w.-]*$/)
  .refine(value => !/\.md$|\.$/i.test(value), '索引路径不含扩展名');
export const subjectsSchema = z.strictObject({
  date, classes: z.record(key, subject).refine(entries => Object.keys(entries).length > 0, '缺少论文索引'),
});

const paper = z.strictObject({
  id, title: text, name: text, subject, published: day, authors: text, url,
  reason: text, problem: text, novelty: text, result: text, limit: text, landing: text,
  code: optionalUrl, product: optionalUrl, exercise: text,
  services: z.array(service).superRefine((refs, ctx) => unique(ctx, refs)),
});
const periods = /** @type {const} */ (['month', 'half']);
const trend = z.strictObject({
  period: z.enum(periods), subject, title: text, why: text, next: text, papers: paperRefs,
});
export const papersSchema = z.strictObject({
  ...report, latest: paperRefs, hot: paperRefs,
  papers: z.array(paper).min(8), trends: z.array(trend).min(4).max(8),
}).superRefine((doc, ctx) => {
  const ids = doc.papers.map(item => item.id);
  unique(ctx, ids, 'papers', 'id');
  doc.papers.forEach((item, i) => {
    if (item.published >= doc.date) {
      ctx.addIssue({ code: 'custom', path: ['papers', i, 'published'], message: '论文公开时间应早于核验日' });
    }
  });
  for (const period of periods) {
    const count = doc.trends.filter(item => item.period === period).length;
    if (count < 2 || count > 4) {
      ctx.addIssue({ code: 'custom', path: ['trends'], message: period + ' 需要 2 到 4 条趋势' });
    }
  }
  /** @param {string[]} refs @param {(string|number)[]} path */
  function checkRefs(refs, path) {
    refs.forEach((ref, i) => {
      if (!ids.includes(ref)) ctx.addIssue({ code: 'custom', path: [...path, i], message: '未找到该论文' });
    });
  }
  checkRefs(doc.latest, ['latest']);
  checkRefs(doc.hot, ['hot']);
  doc.trends.forEach((item, i) => checkRefs(item.papers, ['trends', i, 'papers']));
});

const servicePart = z.strictObject({
  services: z.array(serviceSchema).length(serviceSlugs.length), overview: servicesSchema,
});
const paperPart = z.strictObject({ papers: papersSchema, subjects: subjectsSchema });

/** @param {ReadonlyArray<string>} agentSlugs */
function checkServices(agentSlugs) {
  /** @param {z.infer<typeof servicePart>} doc @param {z.RefinementCtx} ctx */
  return function check(doc, ctx) {
    unique(ctx, doc.services.map(s => s.slug), 'services', 'slug');
    doc.services.forEach((s, i) => {
      if (s.date > doc.overview.date) {
        ctx.addIssue({ code: 'custom', path: ['services', i, 'date'], message: '档案日期晚于服务观察日期' });
      }
      s.adoptions.forEach((item, j) => {
        if (item.agentSlug && !agentSlugs.includes(item.agentSlug)) {
          ctx.addIssue({ code: 'custom', path: ['services', i, 'adoptions', j, 'agentSlug'], message: '未找到该 Agent' });
        }
      });
    });
  };
}

/** @param {z.infer<typeof paperPart>} doc @param {z.RefinementCtx} ctx */
function checkPapers(doc, ctx) {
  if (doc.papers.date !== doc.subjects.date) {
    ctx.addIssue({ code: 'custom', path: ['subjects', 'date'], message: '论文与分类日期不一致' });
  }
}

/** @param {unknown} data @param {ReadonlyArray<string>} agentSlugs */
export function validateServices(data, agentSlugs) {
  return servicePart.superRefine(checkServices(agentSlugs)).parse(data);
}

/** @param {unknown} data */
export function validatePapers(data) {
  return paperPart.superRefine(checkPapers).parse(data);
}

/** @param {unknown} data @param {ReadonlyArray<string>} agentSlugs */
export function validateResearch(data, agentSlugs) {
  return servicePart.merge(paperPart).superRefine(checkServices(agentSlugs)).superRefine(checkPapers).parse(data);
}
