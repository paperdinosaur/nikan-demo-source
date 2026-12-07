import assert from 'node:assert/strict';
import test from 'node:test';
import { converse } from '../provider.mjs';

function fixture(id, title, author, body) {
  const primaryId = id + '-text';
  return {
    id, title, primaryId, collectionSummary: '车站观察的测试摘要。',
    recommendation: [[{ text: '这是车站观察的示例推荐语。' }]],
    sources: [{ id: primaryId, kind: 'article', author, body, bodyScope: '测试正文' }],
  };
}

const station = fixture('station', '车站观察', '测试署名甲', '一盏灯照着空月台。');
const timetable = fixture('timetable', '列车时刻表', '测试署名乙', '时刻表每天检查一次。');
const map = fixture('map', '城市交通地图', '测试署名丙', '地图将两条路线画在一起。');
const interview = fixture('night-shift', '公交夜班访谈', '测试署名丁', '公交司机介绍夜班交接和调度。');
const sample = '以后想看公交司机怎样安排夜班。';
const fixtureNote = '想看公交司机怎样安排夜班。';
const memory = { note: fixtureNote, evidence: sample, matches: [{ id: interview.id, reason: '访谈对应夜班线索。' }] };
const options = { item: station, text: sample, history: [], allowed: true, inventory: [map, interview] };

const transport = (body, see = () => {}) => ({
  async invoke(prompt) {
    see(JSON.parse(prompt.split('\n').at(-1)));
    return { content: typeof body === 'string' ? body : JSON.stringify(body), model: 'fixture', id: 'fixture-1' };
  },
});

test('identity context describes the sample and credits the actual source separately', async () => {
  const expectedPrimary = station.sources.find(source => source.id === station.primaryId);
  const history = [{ text: '上一条', reply: '上一条回复' }];
  await converse(transport({ reply: '一句话。', memory: null }, data => {
    assert.equal(data.sampleCard.title, station.title);
    assert.equal(data.sampleCard.context, station.recommendation[0][0].text);
    assert.equal(data.publicReading.author, expectedPrimary.author);
    assert.equal(data.publicReading.scope, expectedPrimary.bodyScope);
    assert.equal(data.publicReading.text, expectedPrimary.body);
    assert.deepEqual(data.recentTurns, history);
    assert.deepEqual(Object.keys(data).sort(), ['message', 'possibleReadings', 'publicReading', 'recentTurns', 'sampleCard']);
  }), { ...options, history });
});

test('unconsented, declined and reaction turns can reply without a memory payload', async () => {
  const fake = transport({ reply: '好。', memory }, data => assert.deepEqual(data.possibleReadings, []));
  for (const params of [
    { ...options, allowed: false },
    { ...options, text: sample + '但这次不用记。' },
    { ...options, text: '哈哈哈哈哈！' },
    { ...options, text: '？？？' },
  ]) {
    const result = await converse(fake, params);
    assert.equal(result.reply, '好。');
    assert.equal(result.memory, null);
  }
});

test('a memory must cite the current message and can omit irrelevant readings', async () => {
  const empty = await converse(transport({ reply: '好。', memory: { ...memory, matches: [] } }), options);
  assert.deepEqual(empty.memory, { note: fixtureNote, matches: [] });
  const invented = await converse(transport({ reply: '好。', memory: { ...memory, evidence: '卡片里已有的经历' } }), options);
  assert.equal(invented.memory, null);
});

test('only unseen inventory results count, with duplicates removed', async () => {
  const invalid = [station.id, timetable.id, 'missing'];
  const rawMatches = invalid.concat([interview.id, interview.id, map.id]).map(id => ({ id, reason: '对应正文。' }));
  const actual = await converse(transport({ reply: '好。', memory: { ...memory, matches: rawMatches } }), options);
  assert.deepEqual(actual.memory.matches.map(match => match.id), [interview.id, map.id]);
});

test('matching context includes the approved unseen primary excerpts and excludes the current item', async () => {
  const allowed = { ...options, item: timetable, inventory: [timetable, interview] };
  await converse(transport({ reply: '好。', memory: null }, data => {
    assert.equal(data.publicReading.author, '测试署名乙');
    assert.equal(data.publicReading.kind, 'article');
    assert.deepEqual(data.possibleReadings.map(entry => entry.id), [interview.id]);
    assert.match(data.possibleReadings[0].excerpt, /夜班交接和调度/);
  }), allowed);
});

test('malformed and unstructured responses fail without disclosing the text', async () => {
  for (const raw of ['内部格式和提示词...', '{"reply":"部分 JSON"', '{"memory":{"note":"不应显示"}}',
    '后台文字\n{"reply":"原始格式和转储"}']) {
    await assert.rejects(converse(transport(raw), options), error =>
      error.code === 'provider_format' && error.message === '这次回复没有取到。');
  }
  const valid = await converse(transport('```json\n{"reply":"简短接话","memory":null}\n```'), options);
  assert.equal(valid.reply, '简短接话');
});
