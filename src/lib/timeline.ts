import { getPublished, hrefOf, TYPE_LABEL, fmtDate, fmtShort, type Item } from './content';

export interface TimelineItem {
  title: string;
  href: string;
  type: string;
  typeLabel: string;
  date: string;
  dateShort: string;
  tags: string[];
}

export interface TimelineGroup {
  key: string;
  label: string;
  items: TimelineItem[];
}

function monday(d: Date): Date {
  const date = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = (date.getDay() + 6) % 7; // 周一 = 0
  date.setDate(date.getDate() - day);
  return date;
}

function toItem(item: Item): TimelineItem {
  return {
    title: item.data.title,
    href: hrefOf(item),
    type: item.data.type,
    typeLabel: TYPE_LABEL[item.data.type],
    date: fmtDate(item.data.date),
    dateShort: fmtShort(item.data.date),
    tags: item.data.tags ?? [],
  };
}

/** 按周聚合，用于首页时间线视图与 /timeline.json。 */
export async function buildTimeline(): Promise<TimelineGroup[]> {
  const items = await getPublished();
  const map = new Map<string, TimelineItem[]>();

  for (const item of items) {
    const mon = monday(item.data.date);
    const key = fmtDate(mon);
    const bucket = map.get(key) ?? [];
    bucket.push(toItem(item));
    map.set(key, bucket);
  }

  return [...map.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([key, list]) => ({
      key,
      label: labelOf(key),
      items: list,
    }));
}

function labelOf(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  const mon = new Date(y, m - 1, d);
  const sun = new Date(mon);
  sun.setDate(mon.getDate() + 6);
  return `${mon.getFullYear()}年${mon.getMonth() + 1}月${mon.getDate()}日 – ${sun.getMonth() + 1}月${sun.getDate()}日`;
}
