import test from 'node:test';
import assert from 'node:assert/strict';
import { observationSchema, validateObservation } from '../src/lib/observation-schema.mjs';

// 所有交付物和引用都在内存中构造，不读写实际档案。
const agents = [
  { slug: 'alpha', company: 'A', sources: [{ id: 'guide' }, { id: 'v2-0' }] },
  { slug: 'beta-2', company: 'B', sources: [{ id: 'blog' }] },
];
const date = '2024-03-01';
const evidence = ref => ({ text: '依据', ref });
const story = (id, day) => ({
  id, date: day, track: 'T01', title: '标题', what: '变化', why: '缘由',
  analysis: '分析', watch: '后续', refs: ['alpha#guide'],
});
const period = () => ({
  date, verdict: '结论', trends: ['T03', 'T08', 'T01'].map(track => ({
    track, title: '标题', direction: '演进方向', summary: '摘要', why: '原因',
    cases: [evidence('alpha#v2-0'), evidence('beta-2#blog')], counter: '分歧', watch: '观察',
  })),
});
function sample() {
  return {
    brief: {
      date, checked: ['alpha', 'beta-2'], note: '核验范围',
      yesterday: [story('first', '2024-02-29')], week: [story('second', '2024-02-23')],
    },
    month: period(), quarter: period(), half: period(),
    questions: {
      date, items: ['Q01', 'Q02', 'Q03', 'Q04', 'Q05'].map(id => ({
        id, title: '问题', position: '判断', change: '变化',
        support: [evidence('alpha#guide')], counter: [evidence('beta-2#blog')],
        unknown: '缺口', revisit: '复核条件',
      })),
    },
  };
}
function reject(path, value) {
  const data = sample();
  const parts = path.split('.');
  const key = parts.pop();
  parts.reduce((obj, part) => obj[part], data)[key] = value;
  assert.throws(() => validateObservation(data, agents), err => err.message.includes(path), path);
}

test('可跨闰日和年界，保留原有顺序，允许空巡检或没有重大变化', () => {
  const data = sample();
  assert.deepEqual(validateObservation(data, agents), sample());
  for (const section of Object.values(data)) section.date = '2025-01-01';
  data.brief.yesterday[0].date = '2024-12-31';
  data.brief.week[0].date = '2024-12-25';
  assert.deepEqual(validateObservation(data, agents), data);
  data.brief.yesterday = [];
  data.brief.week[0].date = '2024-12-31';
  assert.deepEqual(validateObservation(data, agents), data);
  data.brief.week = [];
  data.brief.checked = [];
  assert.deepEqual(validateObservation(data, agents), data);
});

test('五份文件须属于同一期且日期精确有效，重点不能越过时间范围', () => {
  reject('brief.date', '2024-02-30');
  reject('brief.week.0.date', '2024-02');
  reject('brief.week.0.date', '2024-02-22');
  reject('brief.week.0.date', '2024-03-01');
  reject('brief.yesterday.0.date', '2024-02-28');
  reject('brief.yesterday.0.date', '2024-03-02');
  for (const key of ['month', 'quarter', 'half', 'questions']) reject(key + '.date', '2024-02-29');
});

test('限制重点数量，拒绝重复收录、重复巡检、非法编号或空白正文', () => {
  const items = Array.from({ length: 6 }, (_, i) => story('story-' + i, '2024-02-29'));
  reject('brief.yesterday', items.slice(0, 4));
  reject('brief.week', items);
  reject('brief.week.0.id', 'first');
  reject('brief.week.0.id', '../story');
  reject('brief.yesterday.0.track', 'T00');
  reject('brief.checked.1', 'alpha');
  reject('brief.checked.0', 'unknown');
  reject('brief.note', ' ');
  reject('brief.yesterday.0.analysis', '\n');
  reject('brief.week.0.refs', []);
  reject('brief.week.0.refs.1', 'alpha#guide');
});

test('各时间范围独立选择 3 至 5 条主线，每条至少两款不同产品', () => {
  const { trends } = period();
  reject('month.trends', trends.slice(0, 2));
  reject('quarter.trends', Array.from({ length: 6 }, (_, i) => ({ ...trends[0], track: 'T0' + (i + 1) })));
  reject('half.trends.1.track', 'T03');
  reject('month.trends.0.track', 'T09');
  reject('quarter.trends.0.cases', [evidence('alpha#guide'), evidence('alpha#v2-0')]);
  reject('half.trends.0.cases', []);
});

test('五个研究问题均需有支持证据、反证、缺口和复核条件', () => {
  reject('questions.items', sample().questions.items.slice(1));
  reject('questions.items.1.id', 'Q01');
  reject('questions.items.3.id', 'Q06');
  reject('questions.items.0.counter', []);
  reject('questions.items.4.support', []);
  reject('questions.items.2.unknown', '  ');
  reject('questions.items.3.revisit', '');
});

test('每条引用都要绑定具体产品及其来源，不能跨产品借用来源编号', () => {
  reject('brief.yesterday.0.refs.0', 'alpha#blog');
  reject('brief.week.0.refs.0', 'beta-2#guide');
  reject('brief.week.0.refs.0', 'alpha#guide#page');
  for (const key of ['month', 'quarter', 'half']) reject(key + '.trends.1.cases.1.ref', 'unknown#blog');
  for (const key of ['support', 'counter']) reject('questions.items.3.' + key + '.0.ref', 'alpha#missing');
});

test('外层、正文和证据对象拒绝未约定的字段', () => {
  const data = sample();
  data.extra = true;
  data.brief.week[0].extra = true;
  data.month.trends[0].cases[0].extra = true;
  const result = observationSchema.safeParse(data);
  assert.equal(result.success, false);
  const paths = result.error.issues.filter(i => i.code === 'unrecognized_keys').map(i => i.path.join('.'));
  assert.deepEqual(paths.sort(), ['', 'brief.week.0', 'month.trends.0.cases.0']);
});
