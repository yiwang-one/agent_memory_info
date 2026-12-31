// 验收 Trae 提交的公司档案和商业观察。只校验原稿，不生成、重排或改写内容。
import { z } from 'zod';
import { serviceSlugs } from './research-schema.mjs';

const draftPath = /(?:\.state[\\/]business|\.trae[\\/]rules|docs[\\/]trae-business\.md|\b(?:china|global-[ab]|overview)\.json\b|file:\/\/\/|[a-z]:[\\/](?:users|project)[\\/])/i;
const text = z.string().regex(/\S/, '缺少正文')
  .refine(value => !draftPath.test(value), '公开正文不可包含交稿说明或本机路径');
const reserved = /^(?:companies|customers|funding|timeline|index|con|prn|aux|nul|(?:com|lpt)[1-9])$/;
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, '标识只用小写英数和连字符')
  .refine(value => !reserved.test(value), '公司标识不能使用站点保留路径或 Windows 设备名');
const day = z.string().date('需要有效的 YYYY-MM-DD 日期');
const date = day.refine(value => value <= new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10),
  '核验日不能晚于北京时间今天');
const eventDate = z.union([day, z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/)]);
const url = z.string().refine(value => {
  if (!/^https:\/\/[^/\s\\][^\s\\]*$/i.test(value) || !URL.canParse(value)) return false;
  const link = new URL(value);
  const host = link.hostname.replace(/\.$/, '');
  if (link.username || link.password || !host.includes('.') || /(^|\.)(localhost|local|internal)$|^[\d.]+$/.test(host)) return false;
  if (host.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return false;
  const hidden = /^(?:utm_.*|gclid|fbclid|msclkid|api[_-]?key|(?:access[_-]?|private[_-]?)?token|authorization|password|client_secret|x-amz-signature)$/i;
  return !Array.from(link.searchParams.keys()).some(key => hidden.test(key));
}, '需要不含凭据与跟踪参数的公开 HTTPS 链接');
const source = z.strictObject({ label: text, url });
const product = source.extend({ name: text, service: z.union([z.literal(''), z.enum(serviceSlugs)]), use: text });
const sale = source.extend({ type: z.enum(['收费方式', '收入披露', '业务规模', '商业路径']), fact: text });
const customer = source.extend({
  name: text, product: text, status: z.enum(['生产使用', '签约', '试点', '生态合作']),
  proof: z.enum(['客户披露', '联合公告', '厂商案例', '公开采购', '媒体报道']),
  use: text, payment: z.enum(['已公开付费', '未披露']), scale: text, scaleUrl: z.union([z.literal(''), url]),
}).superRefine((item, ctx) => {
  if ((item.scale === '未披露') !== (item.scaleUrl === '')) {
    ctx.addIssue({ code: 'custom', path: ['scaleUrl'], message: '披露规模必须有直接来源，未披露时链接留空' });
  }
  const dated = /\b(?:19|20)\d{2}\b/.test(item.scale);
  const quantity = /\d[\d,.]*\s*(?:万|亿|千|百|[KMB])?\s*(?:家|次|人|户|条|台|套|个|名|笔|份|位|用户|客户|账号|账户|租户|实例|调用|会话|请求|部署|记忆|QPS|RPS)/i;
  if (item.scale !== '未披露' && /数据集|测试样本|试验样本|样本量/.test(item.scale)) {
    ctx.addIssue({ code: 'custom', path: ['scale'], message: '试验样本请写在使用说明里，接入用量须单独核实' });
  } else if (item.scale !== '未披露' && (!dated || !quantity.test(item.scale))) {
    ctx.addIssue({ code: 'custom', path: ['scale'], message: '需要年份和带单位的接入用量，无公开数据填未披露' });
  }
});
const funding = source.extend({ date: eventDate, round: text, amount: text, investors: text, scope: text });
const event = source.extend({
  date: eventDate, type: z.enum(['客户', '产品', '定价', '合作', '并购', '经营']), title: text, impact: text,
});
const opportunity = source.extend({ title: text, scenario: text, pilot: text, stop: text });
const company = z.strictObject({
  slug, name: text, region: z.enum(['国内', '海外']), location: text,
  kind: z.enum(['创业公司', '平台厂商', '其他企业']), verified: day,
  profile: text.refine(value => [...value].length <= 45, '简介请控制在 45 字内'), verdict: text,
  products: z.array(product).min(1), sales: z.array(sale).min(1), customers: z.array(customer),
  funding: z.array(funding), events: z.array(event), opportunity, limits: text,
}).superRefine((item, ctx) => {
  const products = new Set();
  item.products.forEach((p, i) => {
    if (products.has(p.name)) ctx.addIssue({ code: 'custom', path: ['products', i, 'name'], message: '公司产品名重复' });
    products.add(p.name);
  });
  item.customers.forEach((c, i) => {
    if (!products.has(c.product)) ctx.addIssue({ code: 'custom', path: ['customers', i, 'product'], message: '未找到本公司的对应产品' });
  });
  // 三类记录均为扁平对象。比较全部字段，允许同一事项的不同披露和更正。
  for (const field of /** @type {const} */ (['funding', 'events', 'customers'])) {
    const seen = new Set();
    item[field].forEach((row, i) => {
      const key = JSON.stringify(row, Object.keys(row).sort());
      if (seen.has(key)) ctx.addIssue({ code: 'custom', path: [field, i], message: '同一公司记录完全重复' });
      seen.add(key);
    });
  }
  // 月精度只比较到月份，不替原始证据推断具体日。
  const time = Date.parse(item.verified);
  if (!Number.isFinite(time)) return;
  const end = new Date(time - 86_400_000).toISOString().slice(0, 10);
  for (const field of /** @type {const} */ (['funding', 'events'])) {
    item[field].forEach((row, i) => {
      if (row.date > end.slice(0, row.date.length)) {
        ctx.addIssue({ code: 'custom', path: [field, i, 'date'], message: '事件应截至该公司核验日的前一天' });
      }
    });
  }
  item.funding.forEach((round, i) => {
    if (i === 0) return;
    const previous = item.funding[i - 1].date;
    const length = Math.min(previous.length, round.date.length);
    if (round.date.slice(0, length) > previous.slice(0, length)) {
      ctx.addIssue({ code: 'custom', path: ['funding', i, 'date'], message: '融资应按新到旧排列' });
    }
  });
});
const group = z.strictObject({ date, companies: z.array(company).min(3) });
const overview = z.strictObject({
  date, title: text, summary: text, yesterday: text, month: text, coverage: text,
  highlights: z.array(source.extend({ title: text, text, companies: z.array(slug).min(1) })).min(3).max(5),
  partners: z.array(slug).min(3).max(5),
  watch: z.array(source.extend({ name: text, reason: text })),
});

export const businessSchema = z.strictObject({ china: group, globalA: group, globalB: group, overview })
  .superRefine((doc, ctx) => {
    const slugs = new Set();
    for (const key of /** @type {const} */ (['china', 'globalA', 'globalB'])) {
      const part = doc[key];
      if (part.date !== doc.overview.date) {
        ctx.addIssue({ code: 'custom', path: [key, 'date'], message: '公司稿与商业观察需要同一期' });
      }
      part.companies.forEach((item, i) => {
        const path = [key, 'companies', i];
        if (item.region !== (key === 'china' ? '国内' : '海外')) {
          ctx.addIssue({ code: 'custom', path: [...path, 'region'], message: '公司所在区域与分组不一致' });
        }
        if (item.verified > part.date) {
          ctx.addIssue({ code: 'custom', path: [...path, 'verified'], message: '公司核验日不能晚于出刊日' });
        }
        if (slugs.has(item.slug)) {
          ctx.addIssue({ code: 'custom', path: [...path, 'slug'], message: '公司标识重复' });
        }
        slugs.add(item.slug);
      });
    }
    /** @param {string[]} refs @param {(string|number)[]} path */
    function checkRefs(refs, path) {
      const seen = new Set();
      refs.forEach((ref, i) => {
        if (!slugs.has(ref) || seen.has(ref)) {
          ctx.addIssue({ code: 'custom', path: [...path, i], message: '公司标识不存在或引用重复' });
        }
        seen.add(ref);
      });
    }
    checkRefs(doc.overview.partners, ['overview', 'partners']);
    doc.overview.highlights.forEach((item, i) => checkRefs(item.companies, ['overview', 'highlights', i, 'companies']));
  });

/** @param {unknown} data */
export function validateBusiness(data) {
  return businessSchema.parse(data);
}
