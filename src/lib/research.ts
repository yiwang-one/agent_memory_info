import { validateResearch, serviceSlugs, subjectIds } from './research-schema.mjs';
import { catalog } from './agents';
import { withBase } from './content';

const files = import.meta.glob('../../data/research/**/*.json', { eager: true, import: 'default' });
const read = (path: string) => files['../../data/research/' + path + '.json'];
export const { services, overview, papers, subjects } = validateResearch({
  services: serviceSlugs.map(slug => read('services/' + slug)),
  overview: read('services'), papers: read('papers'), subjects: read('subjects'),
}, catalog.map(p => p.slug));

export type Subject = typeof subjectIds[number];
export type Paper = typeof papers.papers[number];
export type Service = typeof services[number];
export type Adoption = Service['adoptions'][number];
export const subjectLabels = {
  R01: '记忆写入与更新', R02: '表示与存储', R03: '检索与推理', R04: '上下文工程',
  R05: '经验与技能学习', R06: '多 Agent 共享', R07: '评测与安全', R08: '系统与部署',
} as const satisfies Record<Subject, string>;

export const serviceLink = (slug = '') => withBase('/services/' + (slug ? slug + '/' : ''));
export const levelNotes = {
  生产使用: '具名上线案例，仍需核对具体部署范围',
  默认内置: '默认随产品启用，用户数需单独查证',
  官方可选: '接入方提供选项，需主动配置',
  第三方插件: '由服务商或社区适配，需自行安装',
  示例适配: '仅见示例或教程，尚无上线依据',
} satisfies Record<Adoption['level'], string>;
export const levels = Object.keys(levelNotes) as Adoption['level'][];
export const relations = levels.flatMap(level => services.flatMap(service =>
  service.adoptions.flatMap(item => item.level === level ? [{ item, service }] : [])));
export const relationLink = (item: Adoption, service: Service) =>
  serviceLink('adoptions') + '?service=' + service.slug + '&q=' + encodeURIComponent(item.agent);
export const serviceName = (slug: string) => services.find(s => s.slug === slug)!.name;
