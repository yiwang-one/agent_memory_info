import assert from 'node:assert/strict';
import test from 'node:test';
import { agentSchema, catalogSchema, nodeIds } from '../src/lib/agent-schema.mjs';

// 内存中的结构样例，校验失败测试不改写任何档案。
const refs = ['doc'];
const summary = '示例';
const range = { summary, events: [], refs };
const sample = {
  slug: 'sample', name: 'A', company: 'B', category: 'C', version: 'v1',
  updated: '2024-03-01', verifiedThrough: '2024-02-29', coverage: '缺口', summary,
  architecture: summary, overviewTrend: summary,
  sources: [{ id: 'doc', title: 'T', label: 'L', url: 'https://example.org/doc' }],
  nodes: nodeIds.map((id) => ({
    id, name: id, term: id, brief: 'B', question: 'Q', how: 'H', tradeoff: 'T', refs, topic: 'a',
  })),
  events: [{ id: 'old', date: '2024-02', version: 'v1', title: 'T', summary, body: 'B', refs }],
  trends: { day: range, month: range, half: { ...range, events: ['old'] } },
  topics: ['a', 'b', 'c'].map((id) => ({
    id, label: 'L', title: 'T', lead: 'H', sections: Array(3).fill({ title: 'T', text: 'B' }), refs,
  })),
  insight: {
    title: 'T', lead: 'L', scenario: 'S', groups: [{ name: 'A', text: 'B' }],
    criteria: 'C', server: 'S', refs,
  },
};

test('支持月粒度动态、闰日和窗口空档', () => {
  assert.deepEqual(agentSchema.parse(sample), sample);
});

test('产品编号、名称和路径须唯一，目录保留路径不可用', () => {
  const first = { id: 'AG-01', name: 'A', slug: 'a', category: 'Coding' };
  const second = { id: 'AG-02', name: 'B', slug: 'b', category: 'Coding' };
  assert.deepEqual(catalogSchema.parse([first, second]), [first, second]);
  for (const delta of [{ id: 'AG-01' }, { slug: 'a' }, { name: 'A' }, { slug: 'saved' }]) {
    assert.equal(catalogSchema.safeParse([first, { ...second, ...delta }]).success, false);
  }
});

test('滚动窗口按核验日检查，过期事件仍可保留在历史中', () => {
  const fits = (key, date, updated = '2024-03-01') => {
    const doc = structuredClone(sample);
    doc.updated = updated;
    doc.events[0].date = date;
    doc.trends.half.events = [];
    doc.trends[key] = { ...range, events: ['old'] };
    return agentSchema.safeParse(doc).success;
  };
  assert.ok(fits('day', '2024-02-29'));
  assert.ok(!fits('day', '2024-02'));
  assert.ok(!fits('day', '2024-03-01'));
  assert.ok(fits('month', '2024-02-01'));
  assert.ok(!fits('month', '2024-01-31'));
  assert.ok(fits('half', '2024-02-29', '2024-08-31'));
  assert.ok(!fits('half', '2024-02-28', '2024-08-31'));
  assert.ok(fits('half', '2024-02', '2024-08-31'));
  assert.ok(!fits('half', '2024-01', '2024-08-31'));
  assert.ok(agentSchema.safeParse({ ...sample, updated: '2026-01-01', trends: { ...sample.trends, half: range } }).success);
});

function reject(path, value) {
  const input = structuredClone(sample);
  const parts = path.split('.');
  const key = parts.pop();
  parts.reduce((obj, part) => obj[part], input)[key] = value;
  const result = agentSchema.safeParse(input);
  assert.ok(!result.success && result.error.issues.some((issue) => issue.path.join('.') === path), path);
}

test('拒绝非法日期、重复标识和残缺正文', () => {
  reject('slug', 'saved');
  reject('slug', '../draft');
  reject('updated', '2024-02-30');
  reject('verifiedThrough', '2024-03-02');
  reject('events.0.date', '2023-02-29');
  reject('events.0.date', '2024-13');
  reject('nodes.1.id', 'rules');
  reject('topics.2.id', 'a');
  reject('topics.0.sections', []);
  reject('insight.server', ' ');
});

test('拒绝空证据、悬空引用和重复选择', () => {
  reject('nodes.1.topic', 'missing');
  reject('insight.refs', []);
  reject('trends.half.events.0', 'missing');
  reject('trends.month.refs.0', 'missing');
  reject('trends.half.events.1', 'old');
});

test('拒绝非公开证据地址及含凭据的网址', () => {
  for (const url of ['http://example.org', 'https://127.0.0.1', 'https://a.internal', 'https://user@example.org', 'https://example.org/?token=x']) {
    reject('sources.0.url', url);
  }
});
