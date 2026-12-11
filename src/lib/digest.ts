import fs from 'node:fs';

export interface Digest {
  /** 期号（连续递增，历史越早越小） */
  issue?: number;
  /** 更新时间，如 2026-12-10 22:32 */
  date: string;
  /** 一句话导语（关键项目用 **加粗**） */
  lead?: string;
  /** 本期要点，3~4 条 */
  points?: string[];
  /** 旧格式兼容：整段总结 */
  summary?: string;
  counts: {
    total: number;
    papers: number;
    repos: number;
    news: number;
  };
}

function readJson(path: URL): unknown {
  try {
    return JSON.parse(fs.readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

/** 历期速览（新的在前）；无历史时返回空数组。兼容迁移旧单期 digest.json。 */
export function getDigests(): Digest[] {
  const list = readJson(new URL('../../data/digests.json', import.meta.url));
  if (Array.isArray(list)) return list as Digest[];

  const single = readJson(new URL('../../data/digest.json', import.meta.url));
  if (single && typeof single === 'object') return [single as Digest];

  return [];
}

/** 渲染用视图：旧格式（只有 summary）按句拆分成导语+要点。 */
export function digestParts(d: Digest): { lead: string; points: string[] } {
  if (d.lead || d.points) {
    return { lead: d.lead ?? '', points: d.points ?? [] };
  }
  const sentences = (d.summary ?? '')
    .split(/(?<=。)/)
    .map((s) => s.trim())
    .filter(Boolean);
  return { lead: sentences[0] ?? '', points: sentences.slice(1) };
}

/** **加粗** → <b>，其余转义。 */
export function boldify(text: string): string {
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return escaped.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
}
