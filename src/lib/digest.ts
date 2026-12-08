import fs from 'node:fs';

export interface Digest {
  /** 更新时间，如 2026-12-08 09:00 */
  date: string;
  /** 本期领域动态总结，2~3 句 */
  summary: string;
  counts: {
    total: number;
    papers: number;
    repos: number;
    news: number;
  };
}

/** 读取 pipeline 生成的本期速览；文件不存在（首建/采集未跑过）时返回 null。 */
export function getDigest(): Digest | null {
  try {
    const raw = fs.readFileSync(new URL('../../data/digest.json', import.meta.url), 'utf8');
    return JSON.parse(raw) as Digest;
  } catch {
    return null;
  }
}
