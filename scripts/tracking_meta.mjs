/**
 * 문항 메타 → 과목 색인(tracking_index.mjs 가 부른다). 원본은 읽기만 하고, 쓸 칸만 뽑는다(문제 글·풀이는 안 들어감).
 * 처음 시범 D:\약점추적 의 scripts/build-index.mjs 를 12-28 에 옮겨 왔다: 교재 목록이 두 벌이면 새 교재가 한쪽에서 빠지기 때문이다.
 * 이상이 있으면 만들지 않고 멈춘다.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { BOOKS, MORE_BOOKS } from '../lib/tracking/books.ts';
import { MACROS, mathProblems, readPrescription } from '../lib/tracking/prescription.ts';

const UNIFIED = process.env.META_UNIFIED ?? 'D:/메타통일/통합본';
const TYPE_TABLES = process.env.META_TYPES ?? 'D:/메타통일/유형표';
const UNSELECTED = process.env.META_UNSELECTED ?? 'D:/교재변형/선정안된문항메타';
const ALGEBRA_TYPES = process.env.META_ALGEBRA_TYPES ?? 'D:/변형문제/data/찾기/유형나무/대수/유형나무_대수.csv';
/** 유형을 아직 안 정한 번호의 단원만: <교재 id>.csv (칸 '번호', '단원'). 저장소에 있어 어느 폴더에서 만들어도 들어간다 */
const UNIT_ONLY = process.env.TRACKING_UNIT_ONLY ?? path.join(import.meta.dirname, '..', 'data', 'tracking-units');
const PRESCRIPTIONS = process.env.TRACKING_PRESCRIPTIONS ?? 'D:/약점추적/처방/처방모음.json';

const DIFFICULTIES = ['하', '중', '중상', '상', '최상'];
const KINDS = { 시너지: null, 내신: 'naesin', 모의고사: 'mock', 자이스토리: 'zistory' };
const usable = (name) => !name.startsWith('_') && name.normalize('NFC').endsWith('.json');

const problemsFound = [];
const complain = (text) => problemsFound.push(text);

async function readMeta(dir) {
  const names = (await readdir(dir)).filter(usable).sort();
  const out = [];
  for (let i = 0; i < names.length; i += 64) {
    out.push(...await Promise.all(names.slice(i, i + 64).map(async (name) => {
      const file = path.join(dir, name);
      for (let attempt = 0; ; attempt++) {
        try {
          return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
        } catch (error) {
          // 메타 담당이 막 쓰는 중일 수 있어 잠깐 뒤 다시 읽는다
          if (attempt < 3) { await new Promise((r) => setTimeout(r, 300)); continue; }
          complain(`읽을 수 없음: ${file} (${error.message})`);
          return null;
        }
      }
    })));
  }
  return out.filter(Boolean);
}

/** 과목마다 유형표가 있는 자리(앞의 것이 큰 표, 뒤는 나중에 더한 유형). 대수만 큰 표가 변형문제 폴더에 있다. */
const tableFiles = (subject) => [
  subject === '대수' ? ALGEBRA_TYPES : path.join(TYPE_TABLES, `${subject}_유형표.csv`),
  path.join(TYPE_TABLES, `${subject}_새유형.csv`),
];

function csvRows(file) {
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, ''), rows = [[]];
  let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true;
    else if (c === ',' || c === '\n') { rows.at(-1).push(cell.replace(/\r$/, '')); cell = ''; if (c === '\n') rows.push([]); }
    else cell += c;
  }
  if (cell) rows.at(-1).push(cell);
  return rows;
}

/** 유형표의 코드 → 이름. 이름은 메타의 '문제유형'과 견주는 데만 쓴다(화면에는 메타의 이름). */
function typeTable(subject) {
  const names = new Map(), used = [];
  for (const file of tableFiles(subject)) {
    if (!existsSync(file)) continue;
    used.push(file);
    const rows = csvRows(file);
    const [code, name] = [rows[0].indexOf('유형코드'), rows[0].indexOf('유형이름')];
    if (code < 0 || name < 0) { complain(`유형표 칸을 모름: ${file}`); continue; }
    for (const row of rows.slice(1)) if (row[code]) names.set(row[code], row[name]);
  }
  return { names, used };
}

const answerText = (a) => {
  if (!a || typeof a !== 'object') return String(a ?? '');
  const circled = a['번호'] ? '①②③④⑤'[Number(a['번호']) - 1] ?? String(a['번호']) : '';
  return [circled, a['값'] ?? ''].filter(Boolean).join(' ');
};

/** 처방 글: 읽지 못하면 멈추고, 한 유형의 모양·수식·코드가 이상한 것은 알림만 하고 넘어간다. */
const katex = createRequire(import.meta.url)('../lib/tracking/katex/katex.min.js');
const rawPrescriptions = (() => { try { return JSON.parse(readFileSync(PRESCRIPTIONS, 'utf8').replace(/^\uFEFF/, '')); } catch (error) { complain(`처방 글을 읽을 수 없음: ${PRESCRIPTIONS} (${error.message})`); return {}; } })();
const knownCodes = new Set();
let mathCount = 0;
function prescriptionsFor(types) {
  const out = {}, notes = [], none = [];
  for (const code of types.keys()) {
    if (!(code in rawPrescriptions)) { none.push(code); continue; }
    const rx = readPrescription(rawPrescriptions[code]);
    if (!rx) { notes.push(`처방 칸이 비었거나 모양이 다름(화면에 안 나옴): ${code}`); continue; }
    const texts = [rx.why, rx.review, rx.start, rx.check].flat();
    notes.push(...mathProblems(texts, (tex) => { mathCount++; katex.renderToString(tex, { throwOnError: true, strict: 'error', macros: { ...MACROS } }); }).map((x) => `처방 수식 ${code}: ${x}`));
    const lost = rx.before.filter((c) => !types.has(c));
    if (lost.length) notes.push(`처방 ${code} 의 먼저 볼 유형이 유형표에 없음: ${lost.join(', ')}`);
    out[code] = rx;
  }
  if (none.length) notes.push(`처방 없는 유형 ${none.length}개: ${none.join(', ')}`);
  for (const n of notes) console.log(`  알림: ${n}`);
  return out;
}

/** 통합본에 메타가 없는 번호의 단원 [번호, 단원 자리]. 통합본에 있는 번호는 통합본이 이긴다 */
function unitOnlyFor(book, keys, unitAt) {
  const file = path.join(UNIT_ONLY, `${book.textbook}.csv`);
  if (!existsSync(file)) return [];
  const [head, ...rows] = csvRows(file).filter((r) => r.some(Boolean)), [no, unit] = [head.indexOf('번호'), head.indexOf('단원')];
  const seen = new Map(), strange = new Set();
  if (no < 0 || unit < 0) complain(`단원만 있는 목록의 칸을 모름: ${file}`);
  else for (const row of rows) {
    const n = Number(row[no]);
    if (!Number.isInteger(n) || n < 1 || n > book.last || seen.has(n) || !row[unit]) { complain(`단원만 있는 목록의 번호가 이상함: ${book.name} ${row[no]} (${file})`); continue; }
    seen.set(n, row[unit]);
    if (!unitAt.has(row[unit])) strange.add(row[unit]);
  }
  if (strange.size) console.log(`  알림: ${book.name} 단원 이름이 통합본에 없어 뺐습니다(data/tracking-units 를 고쳐 주세요): ${[...strange].join(', ')}`);
  return [...seen].filter(([n, u]) => unitAt.has(u) && !keys.has(`${book.textbook}/${String(n).padStart(4, '0')}`)).map(([n, u]) => [n, unitAt.get(u)]).sort((a, b) => a[0] - b[0]);
}

async function build({ subject, file, textbook: synergy }) {
  const rows = [], more = new Map(MORE_BOOKS.filter((b) => b.subject === subject).map((b) => [b.folder, b]));
  const root = path.join(UNIFIED, subject);
  for (const kind of readdirSync(root, { withFileTypes: true })) {
    if (!kind.isDirectory() || kind.name.startsWith('_')) continue;
    const name = kind.name.normalize('NFC');
    if (!(name in KINDS) && !more.has(name)) { complain(`모르는 폴더: ${subject}/${name} (새 교재면 lib/tracking/books.ts 의 MORE_BOOKS 에 한 줄 더해 주세요)`); continue; }
    for (const m of await readMeta(path.join(root, kind.name))) rows.push({ m, kind: name, selected: 1 });
  }
  for (const m of await readMeta(path.join(UNSELECTED, subject))) rows.push({ m, kind: '시너지', selected: 0 });

  const table = typeTable(subject);
  const units = new Map(), types = new Map(), sources = new Map(), keys = new Set(), unnamed = new Set(), renamed = new Set();
  const list = rows.map(({ m, kind, selected }) => {
    const id = m['문항ID'];
    const book = more.get(kind), numbered = kind === '시너지' || book;
    const textbook = kind === '시너지' ? synergy : book?.textbook ?? KINDS[kind];
    const problemKey = numbered ? String(m['번호']).padStart(4, '0') : id;
    if (book && !(Number.isInteger(m['번호']) && m['번호'] >= 1 && m['번호'] <= book.last)) complain(`${book.name} 에 없는 번호: ${id} (${m['번호']})`);
    const key = `${textbook}/${problemKey}`;
    if (!id || keys.has(key)) complain(`문항이 겹침: ${key} (${id})`);
    keys.add(key);
    if (m['과목'] !== subject) complain(`과목이 다름: ${id} (${m['과목']})`);
    if (!DIFFICULTIES.includes(m['난이도'])) complain(`난이도를 모름: ${id} (${m['난이도']})`);
    if (!m['단원']) complain(`단원이 빔: ${id}`);
    const code = m['유형코드'] || '';
    const typeName = m['문제유형'] || '';
    if (code) {
      if (!types.has(code)) types.set(code, { name: typeName, unit: m['단원'] });
      else if (types.get(code).name !== typeName) complain(`유형 이름이 둘: ${code} (${types.get(code).name} / ${typeName})`);
      if (table.names.size && !table.names.has(code)) unnamed.add(code);
      else if (table.names.size && table.names.get(code) !== typeName) renamed.add(`${code}(메타 '${typeName}' / 표 '${table.names.get(code)}')`);
    }
    const image = String(m['그림파일'] ?? '').replaceAll('\\', '/');
    const cut = image.lastIndexOf('/') + 1;
    const sourceName = m['출처'] || kind;
    const sourceKey = `${textbook}|${sourceName}|${image.slice(0, cut)}`;
    if (!sources.has(sourceKey)) sources.set(sourceKey, { textbook, name: sourceName, kind, imageBase: image.slice(0, cut) });
    if (!units.has(m['단원'])) units.set(m['단원'], []);
    if (kind === '시너지') units.get(m['단원']).push(Number(m['번호']));
    return { sourceKey, problemKey, m, code, selected, image: image.slice(cut) };
  });

  // 단원 순서 = 시너지에서 나오는 자리(가운데 번호) 순서
  const middle = (a) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : Infinity);
  const unitList = [...units].sort((a, b) => middle(a[1]) - middle(b[1]) || a[0].localeCompare(b[0], 'ko')).map(([u]) => u);
  const typeList = [...types].sort((a, b) => unitList.indexOf(a[1].unit) - unitList.indexOf(b[1].unit) || a[0].localeCompare(b[0], 'ko'));
  const unitAt = new Map(unitList.map((u, i) => [u, i])), typeAt = new Map(typeList.map(([c], i) => [c, i]));
  const sourceAt = new Map([...sources.keys()].map((k, i) => [k, i]));
  const problems = list.map((r) => [
    sourceAt.get(r.sourceKey), r.problemKey, r.m['번호'] ?? '', r.code ? typeAt.get(r.code) : -1, unitAt.get(r.m['단원']),
    DIFFICULTIES.indexOf(r.m['난이도']), r.selected, r.m['세부주제'] ?? '', answerText(r.m['정답']), r.image === `${r.problemKey}.png` ? '' : r.image,
  ]).sort((a, b) => a[0] - b[0] || String(a[1]).localeCompare(String(b[1]), 'ko', { numeric: true }));

  const unitOnly = Object.fromEntries([...more.values()].map((b) => [b.textbook, unitOnlyFor(b, keys, unitAt)]).filter(([, list]) => list.length));
  for (const [textbook, list] of Object.entries(unitOnly)) console.log(`  ${textbook}: 단원만 있는 번호 ${list.length}개`);

  // 시너지는 1번부터 빠짐없이 있어야 한다
  const numbers = new Set(rows.filter((r) => r.kind === '시너지').map((r) => Number(r.m['번호'])));
  const gaps = Array.from({ length: Math.max(...numbers) }, (_, i) => i + 1).filter((n) => !numbers.has(n));
  if (gaps.length) complain(`시너지 ${subject} 빠진 번호: ${gaps.slice(0, 20).join(', ')}${gaps.length > 20 ? ' …' : ''} (${gaps.length}개)`);
  console.log(`${subject} 유형표: ${table.used.join(' + ') || '못 찾음(메타의 이름만 씀)'}`);
  if (unnamed.size) console.log(`  알림: 유형표에 없는 코드 ${[...unnamed].join(', ')}`);
  if (renamed.size) console.log(`  알림: 유형표와 이름이 다른 코드 ${[...renamed].join(', ')}`);
  for (const code of [...table.names.keys(), ...types.keys()]) knownCodes.add(code);
  const prescriptions = prescriptionsFor(types);
  const lost = list.filter((r) => r.image && !existsSync(sources.get(r.sourceKey).imageBase + r.image) && [synergy, ...[...more.values()].map((b) => b.textbook)].includes(sources.get(r.sourceKey).textbook));
  if (lost.length) complain(`${subject} 그림 없음: ${lost.slice(0, 10).map((r) => r.problemKey).join(', ')} (${lost.length}개)`);

  return {
    file, count: problems.length, synergy: numbers.size, more: [...more.values()].map((b) => ({ name: b.name, count: rows.filter((r) => r.kind === b.folder).length })), types: typeList.length, untyped: problems.filter((p) => p[3] < 0).length, prescribed: Object.keys(prescriptions).length,
    json: {
      version: 1, builtAt: new Date().toISOString(), subject, units: unitList,
      types: typeList.map(([code, t]) => [code, t.name, unitAt.get(t.unit)]), sources: [...sources.values()], problems, prescriptions, ...(Object.keys(unitOnly).length && { unitOnly }),
    },
  };
}

/** 과목 파일 이름 → 색인(시너지·고쟁이·내신·모의고사가 함께 든 것) */
export async function buildSubjects() {
  const built = [];
  for (const s of BOOKS) built.push(await build(s));
  const strangers = Object.keys(rawPrescriptions).filter((c) => !knownCodes.has(c));
  if (strangers.length) console.log(`알림: 유형표에 없는 코드의 처방 ${strangers.join(', ')}`);
  if (problemsFound.length) throw new Error(`색인을 만들지 않았습니다(옛 색인 그대로). 이상한 곳 ${problemsFound.length}개:\n${problemsFound.slice(0, 40).map((p) => `  - ${p}`).join('\n')}`);
  for (const b of built) console.log(`${b.json.subject}: ${b.count}문항(시너지 ${b.synergy}${b.more.map((m) => `, ${m.name} ${m.count}`).join('')}) · 유형 ${b.types} · 유형 없음 ${b.untyped} · 처방 ${b.prescribed}`);
  console.log(`모두 ${built.reduce((n, b) => n + b.count, 0)}문항, 처방 ${built.reduce((n, b) => n + b.prescribed, 0)}유형(수식 ${mathCount}개 그려 봄)`);
  return new Map(built.map((b) => [b.file, b.json]));
}
