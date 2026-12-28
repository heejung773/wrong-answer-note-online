/** 셀 자료 켜고 끄기·풀릴 문제 고르기. 수는 색인 파일을 바로 읽어 따로 센 값과 견준다(판정 코드를 쓰지 않음). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { IndexFile } from '../../lib/tracking/catalog.ts';
import { KIND_NAME, kindOf, linkSame, openExams, withExams, type ExamsFile, type Kind } from '../../lib/tracking/exams.ts';
import { judge } from '../../lib/tracking/judge.ts';
import { openSubject } from '../../lib/tracking/more-books.ts';
import { pickSet, practiceFor, redoList } from '../../lib/tracking/recommend.ts';
import { eventsOf, type Session } from '../../lib/tracking/records.ts';
import { ALL_ON, counted, drawFrom, kindsIn, readUse, saveUse, type Use } from '../../lib/tracking/use.ts';

const DATA = path.join(import.meta.dirname, '..', '..', 'data', 'tracking'), skip = existsSync(path.join(DATA, 'exams-naesin.json')) ? false : 'data/tracking 이 없음(npm run tracking:index)';
const read = (name: string) => JSON.parse(readFileSync(path.join(DATA, `${name}.json`), 'utf8'));
const CM1 = 'synergy-common-math-1', GO = 'gojaengi-common-math-1', NAESIN = 'naesin/와부고1_2026_1학기중간', KINDS = Object.keys(KIND_NAME) as Kind[];
const raw: IndexFile = skip ? null : read('common-math-1'), rawExams: ExamsFile = skip ? null : read('exams-naesin');
const set = skip ? null! : openExams(rawExams), catalog = skip ? null! : withExams(openSubject(raw, CM1), [set]), link = (s: Session[]) => linkSame(eventsOf(s), set.same);
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
let made = 0;
const session = (textbook: string, date: string, solved: number[], wrong: number[]): Session => ({ id: `s${++made}`, studentId: 'a', date, schoolYear: 2026, grade: '고1', textbook, solved, wrong, retry: [], skipped: [], method: 'typed', createdAt: `${date}T00:00:00Z` });
const by = (n: number, k: number) => (n * 7 + k) % 3 === 0;
const sessions = skip ? [] : [
  session(CM1, '2026-04-01', range(1, 160), range(1, 160).filter((n) => by(n, 0))), session(GO, '2026-04-08', range(29, 140), range(29, 140).filter((n) => by(n, 1))),
  session(NAESIN, '2026-04-20', [...set.exams.get(NAESIN)!.known], [...set.exams.get(NAESIN)!.known].filter((n) => by(n, 2))), session(GO, '2026-05-02', range(40, 60), [44]),
];

/** 색인 파일만 보고 센다: 문항 → [유형, 같은 문제 키] */
const plain = new Map<string, [string, string]>();
if (!skip) {
  for (const p of raw.problems) plain.set(`${raw.sources[p[0]].textbook}/${p[1]}`, [p[3] < 0 ? '' : raw.types[p[3]][0], '']);
  for (const e of rawExams.exams) for (const p of e.problems) if (rawExams.subjects[p[1]] === CM1 && p[2] >= 0) plain.set(`naesin/${e.id}/${String(p[0]).padStart(4, '0')}`, [rawExams.types[p[2]][0], p[7]]);
}
function byHand(off: Kind[]) {
  const types: Record<string, [number, number]> = {}, last = new Map<string, [string, boolean]>();
  for (const s of sessions) { if (off.includes(s.textbook === CM1 ? 'synergy' : s.textbook === GO ? 'gojaengi' : 'naesin')) continue;
    for (const n of s.solved) {
      const key = `${s.textbook}/${String(n).padStart(4, '0')}`, [code, same] = plain.get(key) ?? ['', ''], wrong = s.wrong.includes(n);
      if (code) { types[code] ??= [0, 0]; types[code][0]++; if (wrong) types[code][1]++; }
      if (code || s.textbook === GO) last.set(same || key, [key, wrong]);
    } }
  return { types, redo: [...last.values()].filter((x) => x[1]).map((x) => x[0]).sort() };
}

test('켜고 끄기 여덟 가지 모두: 유형마다 푼 수·틀린 수와 다시 풀 문제가 따로 센 것과 같다', { skip }, () => {
  const seen: string[] = [];
  for (const off of [[], ['gojaengi'], ['synergy'], ['naesin'], ['synergy', 'naesin'], ['gojaengi', 'naesin'], ['synergy', 'gojaengi'], ['synergy', 'gojaengi', 'naesin']] as Kind[][]) {
    const events = link(counted(sessions, { ...ALL_ON, off })), hand = byHand(off), result = judge(catalog, events);
    assert.deepEqual(Object.fromEntries(result.types.map((t) => [t.code, [t.attempts, t.wrong]])), hand.types, off.join());
    assert.deepEqual(redoList(catalog, events).map((r) => r.problem.key).sort(), hand.redo, off.join());
    seen.push(`${result.attempts}/${result.wrong}/${hand.redo.length}`);
  }
  assert.equal(new Set(seen).size, 8, seen.join(' '));
  console.log('푼/틀림/다시풀기', seen.join('  '));
});

test('끈 자료는 다시 풀 문제에 없고, 거기서 푼 문제를 안 푼 것으로 권하지도 않는다', { skip }, () => {
  const all = link(sessions), off: Kind[] = ['gojaengi'], mine = link(counted(sessions, { ...ALL_ON, off })), go = catalog.more![0], weak = judge(catalog, mine).types.filter((t) => t.wrong > 1).map((t) => t.code);
  assert.ok(weak.length > 2);
  const solved = new Set(all.map((e) => e.key));
  for (const code of weak) { const p = practiceFor(go, all, code, mine); assert.deepEqual(p.redo, []); assert.ok(p.fresh.every((x) => !solved.has(x.key))); }
  for (const from of ['both', 'synergy', 'gojaengi'] as const) {
    const picked = drawFrom(catalog, { off, from }).map((d) => [d.name, pickSet(d.catalog, all, weak, 4, mine)] as const);
    assert.deepEqual(picked.map((x) => x[0]), { both: ['시너지', '고쟁이'], synergy: ['시너지'], gojaengi: ['고쟁이'] }[from]);
    for (const [name, list] of picked) assert.ok(list.length > 0 && list.every((p) => p.textbook === (name === '시너지' ? CM1 : GO)));
  }
});

test('모두 켜면(처음 상태) 시너지 기록만 있는 학생의 시너지 번호는 전과 같다. 고쟁이 없는 과목에는 고를 것이 없다', { skip }, () => {
  const events = link(sessions.slice(0, 1)), weak = judge(catalog, events).types.filter((t) => t.wrong > 1).map((t) => t.code), [first] = drawFrom(catalog, ALL_ON);
  assert.deepEqual(pickSet(first.catalog, events, weak, 4, events), pickSet(openSubject(raw, CM1), eventsOf(sessions.slice(0, 1)), weak, 4));
  const algebra = openSubject(read('algebra'), 'synergy-algebra');
  assert.equal(algebra.more, undefined); assert.deepEqual(drawFrom(algebra, { off: [], from: 'gojaengi' }).map((d) => d.name), ['시너지']);
  assert.deepEqual(kindsIn(algebra, eventsOf(sessions)), []); assert.deepEqual(kindsIn(catalog, eventsOf(sessions)), ['synergy', 'gojaengi', 'naesin']);
});

test('고른 것은 브라우저에 남고, 모양이 이상하면 모두 켠 것으로', () => {
  const kept = new Map<string, string>(), box = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) }, use: Use = { off: ['gojaengi', 'mock'], from: 'synergy' };
  assert.deepEqual(readUse(box), ALL_ON); saveUse(box, use); assert.deepEqual(readUse(box), use);
  for (const bad of ['', '{', '3', '{"off":"x","from":"toString"}']) { kept.set('tracking-use', bad); assert.deepEqual(readUse(box), ALL_ON, bad); }
  assert.ok(KINDS.includes('gojaengi'));
});

test('시험 색인의 유형 이름이 옛것이어도 과목 색인의 이름으로 한 줄만 나온다', { skip }, () => {
  const naesin = openExams(rawExams), mock = openExams(read('exams-mock') as ExamsFile);
  for (const [file, id] of [['common-math-1', CM1], ['common-math-2', 'synergy-common-math-2'], ['algebra', 'synergy-algebra'], ['calculus-1', 'synergy-calculus'], ['probability-statistics', 'synergy-probability-statistics']]) {
    const c = withExams(openSubject(read(file), id), [naesin, mock]), names = new Map<string, Set<string>>();
    for (const p of c.byKey.values()) if (p.typeCode) names.set(p.typeCode, (names.get(p.typeCode) ?? new Set()).add(p.typeName));
    assert.deepEqual([...names].filter(([code, x]) => x.size > 1 || !x.has(c.types.get(code)!.name)), [], file);
  }
});
