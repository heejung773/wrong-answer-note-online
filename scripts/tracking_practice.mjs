/**
 * 유사문제 문제지에 담을 수 있는 문항 목록: node scripts/tracking_practice.mjs [트윈 사이트 폴더]
 * 트윈 유사문제찾기 자료(site/find)를 읽기만 하고 data/tracking/practice-<과목>.json 을 만든다(문제 글·정답은 넣지 않음).
 * 먼저 npm run tracking:index 와 tracking_exams.mjs 로 만든 색인이 있어야 한다(오답추적 문항 키와 짝을 맞춘다).
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BOOKS } from '../lib/tracking/books.ts';
import { DIFFICULTIES } from '../lib/tracking/settings.ts';

const ROOT = path.join(import.meta.dirname, '..'), OUT = path.join(ROOT, 'data', 'tracking'), FIND = path.join(process.argv[2] ?? 'D:/변형문제/site', 'find');
const json = (file) => JSON.parse(readFileSync(file, 'utf8')), index = (name) => json(path.join(OUT, `${name}.json`));
const SHARD = { '공통수학1': 'cm1', '공통수학2': 'cm2', '대수': 'alg', '미적분Ⅰ': 'calc1', '확률과 통계': 'ps' };
const BOOK = { 'syn-cm1': 'synergy-common-math-1', 'syn-cm2': 'synergy-common-math-2', 'syn-alg': 'synergy-algebra', 'syn-calc1': 'synergy-calculus', 'syn-ps': 'synergy-probability-statistics', 'goj-cm1': 'gojaengi-common-math-1', 'goj-cm2': 'gojaengi-common-math-2' };
const TEST = { hp: '학평', mo: '모평', sn: '수능' };

/** 오답추적에 있는 문항 키 → 유형 코드 */
const known = new Map(), twins = new Map(); // twins = 시험 문항 키 → 똑같은 문제를 대표하는 키
for (const b of BOOKS) { const x = index(b.file); for (const p of x.problems) known.set(`${x.sources[p[0]].textbook}/${p[1]}`, p[3] >= 0 ? x.types[p[3]][0] : ''); }
for (const kind of ['naesin', 'mock']) { const x = index(`exams-${kind}`); for (const e of x.exams) for (const p of e.problems) known.set(`${kind}/${e.id}/${String(p[0]).padStart(4, '0')}`, p[2] >= 0 ? x.types[p[2]][0] : ''); for (const e of x.exams) for (const p of e.problems) if (p[7]) twins.set(`${kind}/${e.id}/${String(p[0]).padStart(4, '0')}`, p[7]); }

/** 트윈 원본 문항 → 오답추적 문항 키(짝이 없으면 빈 글자) */
function keyOf(o) {
  const [, book, no] = o.id.match(/^[BG]:([a-z0-9-]+):(\d+)$/) ?? [];
  if (book) return `${BOOK[book]}/${no.padStart(4, '0')}`;
  const naesin = o.source === 'N' && o.source_id.match(/^내신:([^_:]+)_(\d{4}_[^:]+):고([123]):(\d+)$/);
  if (naesin) return `naesin/${naesin[1]}${naesin[3]}_${naesin[2]}/${naesin[4].padStart(4, '0')}`;
  const mock = o.source === 'M' && o.source_id.match(/^모의고사:g([123])_(\d{4}-\d\d)_(hp|mo|sn):(?:common|stat|q)_(\d+)$/);
  return mock ? `mock/고${mock[1]}_${mock[2]}_${TEST[mock[3]]}/${mock[4].padStart(4, '0')}` : '';
}

const variants = new Map();
for (const file of readdirSync(path.join(FIND, 'v'))) for (const v of json(path.join(FIND, 'v', file)).variants) if (v.review_status !== 'fail' && v.answer) (variants.get(v.parent_id) ?? variants.set(v.parent_id, []).get(v.parent_id)).push(v);

for (const b of BOOKS) {
  const originals = ['s', 'u'].flatMap((d) => json(path.join(FIND, d, `${SHARD[b.subject]}.json`)).originals);
  const types = index(b.file).types.map((t) => t[0]), at = new Map(types.map((t, i) => [t, i])), count = {}, moved = [], byId = new Map(originals.map((o) => [o.id, o]));
  /** 똑같은 문제를 대표하는 이름. 자기 자신이면 빈 글자 */
  const sameOf = (o) => { const twin = o.same_as && byId.get(o.same_as), key = keyOf(twin || o); return twins.get(key) ?? (twin ? (known.has(key) ? key : `twin/${twin.id}`) : ''); };
  const items = originals.flatMap((o) => {
    if (!o.type_id || !o.answer || !o.img || o.onote?.tag?.includes('출제 오류')) return [];
    const guess = keyOf(o), key = known.get(guess) ? guess : '', code = o.type_id.split(':')[2];
    if (key && known.get(key) !== code) moved.push(key);
    const level = DIFFICULTIES.indexOf(o.level), type = at.get(key ? known.get(key) : code);
    if (type === undefined || level < 0) return [];
    const c = count[o.source] ??= { 원본: 0, 짝: 0, 변형: 0 }, mine = (variants.get(o.id) ?? []).flatMap((v) => { const t = at.get(v.type_id.split(':')[2]), l = DIFFICULTIES.indexOf(v.level); return t === undefined || l < 0 ? [] : [[v.id, o.id, t, l, o.source, '', '', '']]; });
    c.원본++; c.변형 += mine.length; if (key) c.짝++;
    return [[o.id, '', type, level, o.source, key, sameOf(o), o.label], ...mine];
  });
  writeFileSync(path.join(OUT, `practice-${b.file}.json`), JSON.stringify({ version: 1, builtAt: new Date().toISOString(), subject: b.subject, types, items }));
  console.log(b.subject, items.length, JSON.stringify(count), `유형이 다른 짝 ${moved.length}${moved.length ? ` (${moved.slice(0, 4)})` : ''}`);
}
