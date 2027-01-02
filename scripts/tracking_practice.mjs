/**
 * 유사문제 문제지에 담을 수 있는 문항 목록: node scripts/tracking_practice.mjs [트윈 사이트 폴더] [--index <색인 폴더>] [--out <폴더>]
 * 트윈 유사문제찾기 자료(find/)를 읽기만 하고 practice-<과목>.json 을 만든다(문제 글·정답은 넣지 않음). 폴더를 안 적으면 data/tracking.
 * 먼저 npm run tracking:index 로 만든 색인이 있어야 한다(오답추적 문항 키와 짝을 맞춘다).
 * 색인에 아직 없는 시험·교재의 문항은 넣지 않고 _유사문제알림.json 에 적는다. 짝 없이 먼저 들어가면 나중에 기록이 이어지지 않기 때문이다.
 * 같은 자료에서 오답입력의 '교과서변형' 색인 exams-tb.json 도 만든다: 책마다 변형1·변형2·원본이 시험 하나씩(모양은 lib/tracking/exams.ts ExamsFile).
 *   유사문제 문제지의 같은 문항과 이어지게 트윈 id 를 함께 적는다. 단원과 번호 차례는 트윈의 tb/<책>.json. 문제 글은 서버만 읽는다.
 * 자동으로 R2 까지 올리는 것은 scripts/tracking_auto.py (트윈 폴더가 아니라 운영에 올라간 판을 꺼내 읽게 한다).
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BOOKS, MORE_BOOKS } from '../lib/tracking/books.ts';
import { DIFFICULTIES } from '../lib/tracking/settings.ts';
import { SETS, textbookId } from '../lib/tracking/textbooks.ts';
import { plain } from './tracking_exams.mjs';

const args = process.argv.slice(2), DATA = path.join(import.meta.dirname, '..', 'data', 'tracking');
const option = (name, or) => { const i = args.indexOf(name); return i < 0 ? or : path.resolve(args.splice(i, 2)[1]); };
const INDEX = option('--index', DATA), OUT = option('--out', DATA), SITE = args[0] ?? 'D:/변형문제/site', FIND = path.join(SITE, 'find');
const json = (file) => JSON.parse(readFileSync(file, 'utf8')), index = (name) => json(path.join(INDEX, `${name}.json`)), pad = (no) => String(no).padStart(4, '0');
const SHARD = { '공통수학1': 'cm1', '공통수학2': 'cm2', '대수': 'alg', '미적분Ⅰ': 'calc1', '확률과 통계': 'ps' };
const TEXTBOOK = new Map([...BOOKS, ...MORE_BOOKS].map((b) => [b.twin, b.textbook]));
const TEST = { hp: '학평', mo: '모평', sn: '수능' };

/** 오답추적에 있는 문항 키 → 유형 코드 */
const known = new Map(), twins = new Map(); // twins = 시험 문항 키 → 똑같은 문제를 대표하는 키
/** 유형 코드 → [이름, 단원]. 색인에 있는 이름이 먼저 */
const typeInfo = new Map(), learn = (code, name, unit) => { if (!typeInfo.has(code)) typeInfo.set(code, [name, unit]); };
const byImage = new Map(), examTypes = new Map(BOOKS.map((b) => [b.textbook, new Set()])), firstMock = {};
for (const b of BOOKS) { const x = index(b.file); for (const [code, name, u] of x.types) learn(code, name, x.units[u]); for (const p of x.problems) known.set(`${x.sources[p[0]].textbook}/${p[1]}`, p[3] >= 0 ? x.types[p[3]][0] : ''); }
for (const kind of ['naesin', 'mock']) {
  const x = index(`exams-${kind}`);
  for (const [code, name, u] of x.types) learn(code, name, x.units[u]);
  for (const e of x.exams) for (const [no, s, t, , , , , same, file] of e.problems) {
    const key = `${kind}/${e.id}/${pad(no)}`;
    known.set(key, t >= 0 ? x.types[t][0] : '');
    if (t >= 0) examTypes.get(x.subjects[s]).add(x.types[t][0]);
    if (same) twins.set(key, same);
    if (e.image && file) byImage.set(e.image + file, key); // 시험 이름에 꼬리말(_대수, _내신테스트)이 붙어도 그림으로 짝을 찾는다
  }
  if (kind === 'mock') for (const e of x.exams) { const [grade, when] = e.id.split('_'); if (!(firstMock[grade] <= when)) firstMock[grade] = when; }
}

/** 트윈 원본 문항 → 오답추적 문항 키(짝이 될 수 없으면 빈 글자) */
function keyOf(o) {
  const [, book, no] = o.id.match(/^[BG]:([a-z0-9-]+):(\d+)$/) ?? [];
  if (book) return `${TEXTBOOK.get(book) ?? `모르는 교재 ${book}`}/${pad(no)}`;
  const naesin = o.source === 'N' && o.source_id.match(/^내신:([^_:]+)_(\d{4}_[^:]+):고([123]):(\d+)$/);
  if (naesin) {
    const [, slug, file] = o.img?.match(/e=([^&]+)&f=(.+\.png)$/) ?? [];
    return byImage.get(`naesin/twin/${slug}/${file}`) ?? `naesin/${naesin[1]}${naesin[3]}_${naesin[2]}/${pad(naesin[4])}`;
  }
  const mock = o.source === 'M' && o.source_id.match(/^모의고사:g([123])_(\d{4}-\d\d)_(hp|mo|sn):(?:common|stat|q)_(\d+)$/);
  return mock ? `mock/고${mock[1]}_${mock[2]}_${TEST[mock[3]]}/${pad(mock[4])}` : '';
}
/** 색인에 들어와야 하는데 아직 없는 문항인지. 교과서와 오답추적에 안 넣는 옛 모의고사(색인의 첫 시험보다 앞)는 짝이 없어도 된다 */
function waits(o, guess) {
  if (known.has(guess) || o.source === 'T') return false;
  const mock = guess.match(/^mock\/(고\d)_(\d{4}-\d\d)_/);
  return o.source === 'M' ? !!mock && mock[2] >= firstMock[mock[1]] : true;
}

const variants = new Map();
for (const file of readdirSync(path.join(FIND, 'v'))) for (const v of json(path.join(FIND, 'v', file)).variants) if (v.review_status !== 'fail' && v.answer) (variants.get(v.parent_id) ?? variants.set(v.parent_id, []).get(v.parent_id)).push(v);

mkdirSync(OUT, { recursive: true });
const notes = { 기다림: {}, 문제오류: [] };
/** 교과서 원본 id → { o, same, variants } */
const school = new Map();
for (const b of BOOKS) {
  const originals = ['s', 'u'].flatMap((d) => json(path.join(FIND, d, `${SHARD[b.subject]}.json`)).originals);
  // 새 시험에만 나오는 새 유형도 담는다(화면도 시험의 유형을 과목에 보탠다)
  const types = [...new Set([...index(b.file).types.map((t) => t[0]), ...examTypes.get(b.textbook)])];
  const at = new Map(types.map((t, i) => [t, i])), count = {}, moved = [], byId = new Map(originals.map((o) => [o.id, o]));
  /** 똑같은 문제를 대표하는 이름. 자기 자신이면 빈 글자 */
  const sameOf = (o) => { const twin = o.same_as && byId.get(o.same_as), key = keyOf(twin || o); return twins.get(key) ?? (twin ? (known.has(key) ? key : `twin/${twin.id}`) : ''); };
  for (const o of originals) if (o.source === 'T') school.set(o.id, { o, same: sameOf(o), variants: variants.get(o.id) ?? [] });
  const items = originals.flatMap((o) => {
    if (!o.type_id || !o.answer || !o.img || o.onote?.tag?.includes('출제 오류')) return [];
    const guess = keyOf(o), key = known.get(guess) ? guess : '', code = o.type_id.split(':')[2];
    if (waits(o, guess)) { const name = guess.replace(/\/\d+$/, '') || o.id; notes.기다림[name] = (notes.기다림[name] ?? 0) + 1; return []; }
    if (key && known.get(key) !== code) moved.push(key);
    const level = DIFFICULTIES.indexOf(o.level), type = at.get(key ? known.get(key) : code);
    if (type === undefined || level < 0) return [];
    // 문제 자체에 오류가 있는 원본(트윈이 담을 때 묻는 것)은 주지 않는다(선생님 2027-01-01). 변형은 따로 검산한 문제라 남기고, 이름을 변형에 적는다
    const wrong = !!o.onote?.ask || !!o.onote?.tag?.includes('문제 오류');
    if (wrong) notes.문제오류.push({ 과목: b.subject, id: o.id, 이름: o.label });
    const c = count[o.source] ??= { 원본: 0, 짝: 0, 변형: 0 }, mine = (variants.get(o.id) ?? []).flatMap((v) => { const t = at.get(v.type_id.split(':')[2]), l = DIFFICULTIES.indexOf(v.level); return t === undefined || l < 0 ? [] : [[v.id, o.id, t, l, o.source, '', '', wrong ? `${o.label} 변형` : '']]; });
    c.변형 += mine.length; if (wrong) return mine;
    c.원본++; if (key) c.짝++;
    return [[o.id, '', type, level, o.source, key, sameOf(o), o.label], ...mine];
  });
  writeFileSync(path.join(OUT, `practice-${b.file}.json`), JSON.stringify({ version: 1, builtAt: new Date().toISOString(), subject: b.subject, types, items }));
  console.log(b.subject, items.length, JSON.stringify(count), `유형이 다른 짝 ${moved.length}${moved.length ? ` (${moved.slice(0, 4)})` : ''}`);
}
console.log(`뺀 문제 오류 ${notes.문제오류.length} · 색인에 아직 없어 기다림 ${JSON.stringify(notes.기다림)}`);

// ── 오답입력의 '교과서변형' ───────────────────────────────────

/** 트윈 글의 상자·줄바꿈 표시를 걷어 낸 글 */
const wordsOf = (text, choices = [], figure = '') => plain({ 문제설명: text, 선지: choices, 그림설명: figure }).replace(/&(lt|gt|amp);/g, (_, x) => ({ lt: '<', gt: '>', amp: '&' })[x]);
function buildTextbooks() {
  const units = new Map(), types = new Map(), exams = [], texts = {};
  const at = (map, key, value) => { if (!map.has(key)) map.set(key, [map.size, value]); return map.get(key)[0]; };
  const subjects = BOOKS.map((b) => b.textbook);
  for (const book of json(path.join(SITE, 'tb', 'index.json')).books) {
    const s = BOOKS.findIndex((b) => b.subject === book.subject), parts = json(path.join(SITE, 'tb', `${book.key}.json`)).units.map((u) => [u.short, u.groups.flatMap((g) => g.nums)]);
    if (s < 0 || book.name !== `${book.pub} ${book.subject}`) throw new Error(`교과서 이름 모양을 모름: ${book.key} ${book.name}`);
    const numbers = parts.flatMap(([, list]) => list), mine = [...school.values()].filter(({ o }) => o.id.startsWith(`T:${book.key}:`));
    const byNo = new Map(mine.map((x) => [Number(x.o.no), x]));
    if (new Set(numbers).size !== numbers.length || numbers.length !== byNo.size || numbers.some((n) => !byNo.has(n))) throw new Error(`교과서 번호와 찾기 자료가 다름: ${book.key}`);
    for (const set of SETS) {
      const textbook = textbookId({ pub: book.pub, subject: book.subject, set });
      const problems = numbers.flatMap((no) => {
        const { o, same, variants: list } = byNo.get(no), v = set === '원본' ? o : list.find((x) => x.candidate_no === SETS.indexOf(set) + 1);
        if (!v) return []; // 내린 변형
        const code = v.type_id?.split(':')[2] ?? '', level = DIFFICULTIES.indexOf(v.level);
        if (code) learn(code, v.type ?? o.type, `${o.subject} > ${o.major} > ${o.unit}`);
        const [name, unit] = typeInfo.get(code) ?? ['', `${o.subject} > ${o.major} > ${o.unit}`];
        if (level < 0) throw new Error(`난이도가 없음: ${v.id}`);
        texts[`${textbook}/${pad(no)}`] = wordsOf(v.text, v.choices, v.figure && '있음');
        const u = at(units, unit, s);
        return [[no, s, code ? at(types, code, [name, u]) : -1, u, level, '', String(v.answer), set === '원본' ? same : '', v.id]];
      }).sort((a, b) => a[0] - b[0]);
      const have = new Set(problems.map((x) => x[0]));
      exams.push({ id: textbook.slice(3), image: '', problems, parts: parts.map(([name, list]) => [name, list.filter((n) => have.has(n))]).filter(([, list]) => list.length) });
    }
  }
  return { version: 1, builtAt: new Date().toISOString(), kind: 'tb', subjects, units: [...units.keys()], types: [...types].map(([code, [, [name, unit]]]) => [code, name, unit]), exams, texts };
}
// 교과서 자료가 이상해도 유사문제 목록은 나가게 한다. 그때는 exams-tb.json 을 만들지 않고 까닭을 적는다
try {
  const textbooks = buildTextbooks();
  writeFileSync(path.join(OUT, 'exams-tb.json'), JSON.stringify(textbooks));
  console.log(`교과서변형 ${textbooks.exams.length}개(책마다 셋) ${textbooks.exams.reduce((n, e) => n + e.problems.length, 0)}문항 · 유형 없음 ${textbooks.exams.flatMap((e) => e.problems).filter((x) => x[2] < 0).length}`);
} catch (error) { notes.교과서변형 = error.message; console.error(`교과서변형 색인을 만들지 못함: ${error.message}`); }
writeFileSync(path.join(OUT, '_유사문제알림.json'), JSON.stringify(notes));
