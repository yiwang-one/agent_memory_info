import fs from 'node:fs';
import yaml from 'js-yaml';

export interface EntityConfig {
  canonical: string;
  aliases: string[];
  kind?: string;
  description?: string;
}

interface EntityFile {
  entities?: EntityConfig[];
}

const raw = fs.readFileSync(new URL('../../data/entities.yaml', import.meta.url), 'utf8');
const parsed = yaml.load(raw) as EntityFile;

export const ENTITIES: EntityConfig[] = parsed.entities ?? [];

const aliasMap = new Map<string, string>();
for (const e of ENTITIES) {
  aliasMap.set(e.canonical.toLowerCase(), e.canonical);
  for (const a of e.aliases ?? []) aliasMap.set(a.toLowerCase(), e.canonical);
}

/** 把任意写法归一成规范实体名；未登记的实体按原样首字母大写保留。 */
export function normalizeEntity(name: string): string {
  const key = name.trim().toLowerCase();
  if (aliasMap.has(key)) return aliasMap.get(key)!;
  return name.trim();
}

export function entityDescription(name: string): string {
  const hit = ENTITIES.find((e) => e.canonical.toLowerCase() === name.toLowerCase());
  return hit?.description ?? '';
}
