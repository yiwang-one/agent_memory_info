import { withBase, type Item } from '../../lib/content';
import { papers, subjectLabels, subjects, type Subject } from '../../lib/research';
import type { readingList } from '../../lib/study';

export const readHref = (id: string) => withBase('/papers/read/' + id + '/');
export const libraryHref = (subject = '') =>
  withBase('/papers/library/') + (subject ? '?subject=' + encodeURIComponent(subject) : '');

export function subjectSections(items: Item[]) {
  const ids = Object.keys(subjectLabels) as Subject[];
  const sections = ids.map((id) => ({
    id,
    label: subjectLabels[id],
    items: items.filter((item) => subjects.classes[item.id] === id),
  }));
  const pending = items.filter((item) => !ids.includes(subjects.classes[item.id]));
  return pending.length ? [...sections, { id: 'pending', label: '待标注', items: pending }] : sections;
}

// 同一篇 arXiv 的摘要、PDF 和不同版本可互链。其他来源只接受完整地址相同。
function sourceId(url: string) {
  const match = /^https?:\/\/(?:www\.|export\.)?arxiv\.org\/(?:abs|pdf|html)\/(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?\/?(?:[?#].*)?$/i.exec(url);
  return match ? 'arxiv:' + match[1] : url;
}

export const samePaper = (url: string, other?: string) => !!other && sourceId(url) === sourceId(other);
export const reviewFor = (url: string) => papers.papers.find((paper) => samePaper(url, paper.url));
export const studyFor = (guides: Awaited<ReturnType<typeof readingList>>, url: string, id?: string) =>
  guides.find((guide) =>
    (id && (guide.article?.data.paper === id || guide.sheet?.paper === id)) ||
    samePaper(url, guide.article?.data.url) || samePaper(url, guide.sheet?.source)
  );
