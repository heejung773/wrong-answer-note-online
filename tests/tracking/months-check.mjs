/** '월별 기록 보기' 화면을 지어낸 학생으로 눌러 확인: node tests/tracking/months-check.mjs [사진 폴더] (1분쯤). 기대하는 수는 아래 기록을 손으로 센 것 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { screen, until, wait } from './quick.mjs';

const CM1 = 'synergy-common-math-1', EXAM = 'mock/고1_2026-06_학평', shots = process.argv[2];
const book = JSON.parse(readFileSync('data/tracking/common-math-1.json', 'utf8')), exams = JSON.parse(readFileSync('data/tracking/exams-mock.json', 'utf8')), exam = exams.exams.find((e) => `mock/${e.id}` === EXAM);
const inExam = new Set(exam.problems.filter((p) => p[2] >= 0).map((p) => exams.types[p[2]][0]));
const byType = Map.groupBy(book.problems.filter((p) => book.sources[p[0]].textbook === CM1 && p[3] >= 0), (p) => p[3]);
/** 시험에 안 나온 유형 여섯: A1 = 유형 A 의 첫 번호 */
const six = [...byType].filter(([t, ps]) => ps.length >= 6 && !inExam.has(book.types[t][0])).slice(0, 6), names = Object.fromEntries(six.map(([t], i) => ['ABCDEF'[i], book.types[t][1]]));
const no = (code) => Number(six['ABCDEF'.indexOf(code[0])][1][Number(code[1]) - 1][1]), nos = (codes) => codes.split(' ').filter(Boolean).map(no).sort((a, b) => a - b);
assert.equal(six.length, 6);

const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, people = ['가상한해', '가상한달', '가상없음', '가상많음', '가상사진', '가상두해', '가상세해'];
let made = 100;
const record = (who, date, wrong, { right = [], textbook = CM1, solved } = {}) => ({ id: uid(++made), student_id: uid(who), rev: 1, solved_on: date, school_year: Number(date.slice(0, 4)), grade: date < '2028' ? '고1' : '고2', textbook, solved: solved ?? [...wrong, ...right].sort((a, b) => a - b), wrong, retry: [], skipped: [], ticked: null, method: 'typed', content_hash: `h${made}`, created_at: `${date}T01:00:00Z`, updated_at: null });
const day = (n) => new Date(Date.UTC(2027, 2, 2) + n * 864e5).toISOString().slice(0, 10), flat = [...byType.values()].flat().map((p) => Number(p[1]));
const db = {
  tracking_students: people.map((name, i) => ({ id: uid(i + 1), name, tag: '', name_key: name, tag_key: '', rev: 1, created_at: '2027-01-01T00:00:00Z', updated_at: null })),
  tracking_grades: people.flatMap((_, i) => [{ student_id: uid(i + 1), school_year: 2027, grade: '고1' }, { student_id: uid(i + 1), school_year: 2028, grade: '고2' }]),
  tracking_records: [
    record(1, '2027-03-05', nos('A1 A2 B1 C1')), record(1, '2027-04-10', nos('B2 D1')), record(1, '2027-06-10', [9, 12], { textbook: EXAM, solved: exam.problems.map((p) => p[0]).sort((a, b) => a - b) }),
    record(1, '2027-07-03', nos('A3 B3 E1'), { right: nos('A1') }), record(1, '2027-09-02', nos('F1'), { right: nos('C1') }), record(1, '2027-12-11', nos('B4 E2')), record(1, '2028-02-08', nos('D2'), { right: nos('A2 A3') }),
    record(2, '2027-01-02', nos('A1 B1')), record(2, '2027-01-09', nos('A2')),
    ...Array.from({ length: 200 }, (_, i) => { const solved = [...new Set(Array.from({ length: 15 }, (__, n) => flat[(i * 37 + n * 5) % flat.length]))].sort((a, b) => a - b); return record(4, day(i * 1.7 | 0), solved.filter((n) => (n * 7 + i) % 3 === 0), { solved }); }),
  ],
};
// 달이 많은 학생: 20달, 32달
for (const [who, n] of [[6, 20], [7, 32]]) for (let i = 0; i < n; i++) db.tracking_records.push(record(who, day(i * 30.5 | 0), nos(i % 3 ? 'A1 B1' : 'C1 D1'), { right: i % 4 === 3 ? nos('C1') : [] }));
// 사진에 쓸 학생: 한 달에 두세 번, 유형 여럿을 되풀이해 틀리고 일부를 다시 맞힘
const kinds = [...byType.values()].filter((ps) => ps.length >= 6).slice(6, 24).map((ps) => ps.map((p) => Number(p[1]))), open = [];
for (let i = 0; i < 26; i++) {
  const date = day(i * 13 + 3); if (date.slice(5, 7) === '08') continue;
  const wrong = [...new Set([0, 1, 2, 3, 4].slice(0, 5 - Math.floor(i / 9) + (i % 3)).map((k) => kinds[(i * 2 + k * 3) % Math.max(5, 18 - Math.floor(i / 2))][(i + k) % 6]))], right = i % 2 ? open.splice(0, 4).filter((n) => !wrong.includes(n)) : [];
  open.push(...wrong); db.tracking_records.push(record(5, date, wrong.sort((a, b) => a - b), { right }));
}

await screen({ db, port: 4420 }, async ({ js, text, has, click, pick, student, picked, open: go, fits, size, shot }) => {
  const ok = (name) => console.log(`  통과 ${name}`);
  const into = async (name, year = '2027') => { await pick('연도', year); await pick('학년', year === '2027' ? '고1' : '고2'); await student(name); await until('목록', async () => (await picked('학생')) === name); };
  const bars = () => js('[...document.querySelectorAll(".bars button")].map((e) => e.ariaLabel.replace(/(\\d+)년 (\\d+)월 /, "$1-$2 "))');
  const groups = () => js('Object.fromEntries([...document.querySelectorAll(".stories")].map((s) => [s.ariaLabel, [...s.querySelectorAll(":scope > ul > li > button .name")].map((e) => e.cloneNode(true)).map((e) => { e.querySelector("small").remove(); return e.innerText.trim(); })]))');
  const WANT = ['2027-3 틀린 문제 4개, 나중에 맞힘 3개', '2027-4 틀린 문제 2개', '2027-5 기록 없음', '2027-6 틀린 문제 2개', '2027-7 틀린 문제 3개, 나중에 맞힘 1개', '2027-8 기록 없음', '2027-9 틀린 문제 1개', '2027-10 기록 없음', '2027-11 기록 없음', '2027-12 틀린 문제 2개', '2028-1 기록 없음', '2028-2 틀린 문제 1개'];

  /** 묶음과 마지막 표시가 맞고, 달 이름이 서로 겹치지 않는다 */
  const signs = async (where) => {
    const bad = await js('[...document.querySelectorAll(".stories")].flatMap((s) => [...s.querySelectorAll(":scope > ul > li > button")].filter((b) => [...b.querySelectorAll(".sign:not(.none)")].at(-1).classList[1] !== (s.ariaLabel === "마지막에 맞힌 유형" ? "right" : "wrong")).map((b) => s.ariaLabel + b.innerText))'); assert.deepEqual(bad, [], where);
    const over = await js('[...document.querySelectorAll(".story-head .dots")].flatMap((d) => { const r = [...d.children].filter((e) => e.innerText).map((e) => { const x = document.createRange(); x.selectNodeContents(e); return x.getBoundingClientRect(); }); return r.slice(1).filter((b, i) => b.left < r[i].right).map((b) => b.left); })'); assert.deepEqual(over, [], `${where} 달 이름 겹침`);
  };
  await go('/tracking#weak', '학년'); await into('가상한해'); await has('월별 기록 보기');
  assert.equal(await js('!!document.querySelector(".bars")'), false, '처음에는 접혀 있다'); await click('월별 기록 보기', '#months h2 button'); await has('달마다 틀린 문제', '#months');
  assert.deepEqual(await bars(), WANT); assert.deepEqual(await js('[...document.querySelectorAll(".year")].map((e) => e.innerText)'), ['2027 고1', '2028 고2']);
  assert.deepEqual(await js('[...document.querySelectorAll(".bar")].map((e) => e.querySelector("b")?.innerText ?? "")'), ['4', '2', '', '2', '3', '', '1', '', '', '2', '', '1']);
  /** 막대 높이가 틀린 문제 수에 비례한다(눌리거나 잘리지 않음) */
  const even = async (where) => { const x = await js('[...document.querySelectorAll(".bar")].filter((e) => Number(e.querySelector("b")?.innerText) > 0).map((e) => [Number(e.querySelector("b").innerText), [...e.querySelectorAll("i")].reduce((n, i) => n + i.getBoundingClientRect().height, 0)])'), one = x[0][1] / x[0][0]; assert.ok(x.every(([n, h]) => Math.abs(h - n * one) < 1), `${where} ${JSON.stringify(x)}`); };
  await even('한 해'); await into('가상한해', '2028'); assert.deepEqual(await bars(), WANT, '학년을 옮겨도 이어진 그대로'); ok('막대: 손으로 센 것과 같음, 해와 학년이 바뀌어도 이어짐, 기록 없는 달은 빈칸');

  const g = await groups(), plain = (s) => s.replace(/\s/g, ''), same = (a, codes, what) => assert.deepEqual(a.map(plain).map((x, i) => (codes[i] && !/\$/.test(names[codes[i]]) ? x : '식')), codes.map((c) => (/\$/.test(names[c]) ? '식' : plain(names[c]))), what);
  assert.deepEqual(Object.keys(g), ['마지막에 맞힌 유형', '여러 달 틀린 유형', '틀린 뒤로 기록이 없는 유형']);
  same(g['마지막에 맞힌 유형'], ['A', 'C'], '맞힘'); same(g['여러 달 틀린 유형'], ['B', 'D', 'E'], '여러 달'); same(g['틀린 뒤로 기록이 없는 유형'].slice(0, 1), ['F'], '모름'); assert.equal(g['틀린 뒤로 기록이 없는 유형'].length, 3);
  assert.deepEqual(await js('[...document.querySelector("[aria-label=\\"여러 달 틀린 유형\\"] li .dots").querySelectorAll(".sign")].map((e) => e.classList[1])'), ['wrong', 'wrong', 'none', 'none', 'wrong', 'none', 'none', 'none', 'none', 'wrong', 'none', 'none']);
  await signs('한 해'); assert.deepEqual(await js('[...document.querySelectorAll(".types-key")].map((e) => e.innerText.replace(/\\s+/g, " ").trim())'), ['틀린 달 맞힌 달 기록 없는 달'], '부호 설명은 한 번만');
  assert.deepEqual(await js('[...document.querySelector(".story-head .dots").children].map((e) => e.innerText)'), ['3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월', '1월', '2월']);
  assert.match(await text('[aria-label="여러 달 틀린 유형"] li .sr'), /^2027년 3월 틀림, 2027년 4월 틀림, 2027년 7월 틀림, 2027년 12월 틀림$/);
  await click('', '[aria-label="마지막에 맞힌 유형"] li > button'); const say = (await text('[aria-label="마지막에 맞힌 유형"] .log')).replace(/\s+/g, '');
  assert.equal(say, `2027. 3. 5. 시너지 ${nos('A1 A2').join(', ')}번 틀림 2027. 7. 3. 시너지 ${no('A3')}번 틀림${no('A1')}번 맞힘 2028. 2. 8. 시너지 ${nos('A2 A3').join(', ')}번 맞힘`.replace(/\s+/g, '')); ok('유형 세 묶음, 누르면 날짜와 번호');

  await click('', '.bars button[aria-label^="2027년 6월"]'); assert.match((await text('.month-log')).replace(/\s+/g, ' '), /^2027년 6월 2027\. 6\. 10\. .*9, 12 ?30문항 중 2개$/); // 시험은 푼 수를 안다
  await click('', '.bars button[aria-label^="2027년 3월"]'); const march = await text('.month-log'); assert.ok(!march.includes('문항 중') && march.includes('나중에 맞힘')); // 교재는 모른다
  await click('', '.bars button[aria-label^="2027년 3월"]'); assert.equal(await js('!!document.querySelector(".month-log")'), false); ok('달을 누르면 그 달 기록, 푼 수는 아는 시험에만');
  await click('', '.bars button[aria-label^="2027년 3월"]'); await fits('1년치');
  await size(390); await js('location.reload()'); await wait(1200); await has('달마다 틀린 문제', '#months'); await wait(200);
  assert.deepEqual(await js('(() => { const b = document.querySelector(".months-box"); return [b.scrollWidth > b.clientWidth, Math.abs(b.scrollLeft + b.clientWidth - b.scrollWidth) < 2, document.documentElement.scrollWidth]; })()'), [true, true, 390], '좁으면 상자 안에서만 밀리고 요즘 달부터 보인다'); await even('390'); await signs('390'); await size(360); await signs('360'); await size(390); if (shots) await shot(path.join(shots, '확인_390.png')); await size(1440);

  await into('가상한달'); await has('2027년 1월 기록만 있습니다.', '#months'); assert.equal(await js('!!document.querySelector(".bars, .stories")'), false); await fits('한 달'); ok('한 달치뿐이면 한 줄만');
  await into('가상없음'); await has('아직 기록이 없습니다.'); assert.equal(await js('!!document.getElementById("months")'), false); ok('기록이 없으면 카드도 없음');

  await into('가상많음'); await has('달마다 틀린 문제', '#months'); await click('월별 기록 보기', '#months h2 button');
  const took = await js('(async () => { const t = performance.now(); document.querySelector("#months h2 button").click(); while (!document.querySelector(".bars")) await new Promise((r) => requestAnimationFrame(r)); return performance.now() - t; })()');
  assert.ok(took < 1000, `${took}`); ok(`1년치 기록 200개(문항 ${db.tracking_records.filter((r) => r.student_id === uid(4)).reduce((n, r) => n + r.solved.length, 0)}개): 펼치는 데 ${Math.round(took)}ms`); await fits('많음'); await even('많음'); await signs('많음');

  for (const [name, n] of [['가상두해', 20], ['가상세해', 32]]) { await into(name); await has('달마다 틀린 문제', '#months'); assert.equal((await bars()).length, n); await fits(name); for (const w of [1440, 768, 390, 360]) { await size(w); await wait(120); await signs(`${name} ${w}`); } await size(1440); } ok('20달·32달도 달 이름이 겹치거나 넘치지 않음');

  await into('가상사진'); await has('달마다 틀린 문제', '#months'); await fits('사진'); await even('사진'); await signs('사진'); const once = await js('[...document.querySelectorAll("[aria-label=\\"여러 달 틀린 유형\\"] > ul > li > button")].map((b) => b.querySelectorAll(".sign.wrong").length)'); console.log(`    여러 달 틀린 유형마다 ✕ 수: ${once}`); await size(1440, 1000); await js('scrollTo(0, 0)');
  if (shots) { await size(1100, 1000); await js('document.querySelectorAll("header.generator-topbar, .side, #redo, #units, #log, #wrong-types, .subjects").forEach((e) => { e.style.display = "none"; }); document.querySelector(".split").style.display = "block"; scrollTo(0, 0)'); await wait(200); await shot(path.join(shots, '04_부호바꿈.png')); }
  await js('location.reload()'); await wait(1200); await has('달마다 틀린 문제', '#months'); ok('펼쳐 둔 것을 기억');
});
console.log('모두 통과');
