/** 오답입력의 '교과서변형'을 지어낸 학생으로 눌러 확인: node tests/tracking/textbook-check.mjs [사진 폴더] (1분쯤). 고르기 → 번호 넣기 → 지난 기록 → 고치기 → 오답분석 → 유사문제 → 지우기 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { screen, until, wait } from './quick.mjs';

const shots = process.argv[2], uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, ME = '가상교과', CM1 = 'synergy-common-math-1';
const tb = JSON.parse(readFileSync('data/tracking/exams-tb.json', 'utf8')), exam = tb.exams.find((e) => e.id === '비상_공통수학1_변형1'), BOOK = `tb/${exam.id}`;
const units = exam.parts, [first, second] = units.filter(([, l]) => l.length >= 5), name = (n) => `${Math.floor(n / 100)}쪽 ${n % 100}번`, at = (n) => `${Math.floor(n / 100)}-${n % 100}`;
const old = { id: uid(50), student_id: uid(1), rev: 1, solved_on: '2026-12-20', school_year: 2027, grade: '고1', textbook: CM1, solved: [3, 4, 5, 6, 7], wrong: [3, 7], retry: [], skipped: [], ticked: null, method: 'typed', content_hash: 'h', created_at: '2026-12-20T01:00:00Z', updated_at: null };
const db = {
  tracking_students: [ME, '가상둘째'].map((n, i) => ({ id: uid(i + 1), name: n, tag: '', name_key: n, tag_key: '', rev: 1, created_at: '2027-01-01T00:00:00Z', updated_at: null })),
  tracking_grades: [1, 2].map((i) => ({ student_id: uid(i), school_year: 2027, grade: '고1' })), tracking_records: [old],
};

await screen({ db, port: 4470 }, async ({ js, text, has, click, type, pick, picked, student, open, fits, size, shot, db: saved }) => {
  const ok = (what) => console.log(`  통과 ${what}`), photo = async (file) => { if (!shots) return; for (const w of [1000, 390]) { await size(w); await js('scrollTo(0, 0)'); await wait(200); await shot(path.join(shots, `${file}_${w}.png`)); } await size(1440); };
  const options = (label) => js(`[...document.querySelector('main select[aria-label="${label}"]').options].filter((o) => !o.disabled).map((o) => o.text)`);
  const cells = () => js('[...document.querySelectorAll("#part .cell")].map((e) => e.ariaLabel)'), value = () => js('document.querySelector("input[name=wrong]").value');
  const mine = () => saved().tracking_records.filter((r) => r.textbook.startsWith('tb/'));
  await open('/tracking', '지난 기록'); await pick('연도', '2027'); await pick('학년', '고1'); await student(ME);

  // 고르기
  assert.deepEqual(await options('자료'), ['시너지', '고쟁이', '교과서변형', '내신', '모의고사']);
  await pick('자료', '교과서변형'); await has('비상 공통수학1 변형 1 번호 넣기');
  assert.deepEqual([await picked('과목'), await picked('출판사'), await picked('푼 것')], ['공통수학1', '비상', '변형 1']);
  assert.deepEqual([await options('과목'), await options('출판사'), await options('푼 것')], [['공통수학1', '공통수학2', '대수', '미적분Ⅰ'], ['비상', '미래엔', '동아'], ['변형 1', '변형 2', '원본']]);
  await pick('출판사', '동아'); await pick('과목', '대수'); await has('비상 대수 변형 1 번호 넣기'); assert.deepEqual(await options('출판사'), ['비상', '미래엔']);
  await pick('푼 것', '변형 2'); await has('비상 대수 변형 2 번호 넣기'); await pick('자료', '시너지'); assert.equal(await picked('과목'), '대수', '보던 과목 그대로');
  await pick('자료', '교과서변형'); await pick('과목', '공통수학1'); await has('비상 공통수학1 변형 1 번호 넣기');
  assert.equal(await js('document.querySelectorAll(".part-cells [role=tab]").length'), units.length); assert.deepEqual(await cells(), units[0][1].map(name)); assert.ok(!(await text()).includes('모두 맞음'));
  await photo('1_자료고르기'); await fits('고르기'); ok('고르기: 과목 → 출판사 → 변형 1·변형 2·원본, 처음엔 보던 과목과 변형 1');

  // 번호 넣기: 글자와 칸
  const [, list] = first, [a, , c] = list;
  await type('input[name=wrong]', '12-99'); await has('틀린 번호: 12쪽 99번은 이 교과서에 없습니다.'); assert.ok(await js('document.getElementById("save").disabled'));
  await type('input[name=wrong]', `${at(a)}, ${name(c)}`); await has(`이 범위로 셉니다: ${list.slice(0, 3).map(at).join(', ')}`.slice(0, 20));
  assert.equal(await js('document.querySelector(".part-cells [aria-selected=true] b").innerText'), first[0], '틀린 번호가 있는 단원이 열린다');
  assert.deepEqual((await cells()).slice(0, 4), [`${name(list[0])} 틀림`, `${name(list[1])} 맞음`, `${name(list[2])} 틀림`, name(list[3])]);
  await click(second[0], '.part-cells [role=tab]'); await click(name(second[1][1]), '#part .cell'); await until('칸 → 글자', async () => (await value()).includes(at(second[1][1])));
  await click(name(second[1][1]), '#part .cell'); assert.ok(!(await value()).includes(at(second[1][1])), '다시 누르면 빠진다'); assert.equal((await cells())[1], name(second[1][1]));
  await click(name(second[1][0]), '#part .cell'); assert.equal((await cells())[0], `${name(second[1][0])} 틀림`);
  await photo('2_번호넣기'); await fits('번호 넣기');
  await click('비상 공통수학1 변형 1 저장', '#save'); await has('방금 저장한 기록');
  const wrong = [a, c, second[1][0]].sort((x, y) => x - y), solved = [...list.slice(0, 3), second[1][0]].sort((x, y) => x - y);
  assert.deepEqual(mine().map((r) => [r.textbook, r.wrong, r.solved, r.method]), [[BOOK, wrong, solved, 'typed']]);
  const shown = wrong.map(at).join(', '), row = '#past tbody tr';
  assert.ok((await text('main')).includes(shown)); assert.ok(!(await js('!![...document.querySelectorAll("main .btn")].find((e) => e.innerText.includes("오답노트 만들기"))')), '오답노트 단추 없음');
  const past = async () => (await js(`document.querySelector(${JSON.stringify(row)}).innerText`)).replace(/\s+/g, ' ');
  assert.match(await past(), /비상 공통수학1 변형 1/); assert.ok((await past()).includes(shown)); assert.ok(!(await text('main')).includes(String(a)), `${a} 꼴은 어디에도 없다`);
  await photo('3_지난기록'); await fits('지난 기록'); ok('번호 넣기: 글자와 칸이 이어지고, 단원 안에서만 범위를 잡아 저장');

  // 같은 날 또 넣기, 전에 틀린 번호
  await type('input[name=wrong]', `${at(list[0])}, ${at(list[3])}`); await has(`전에 틀린 ${name(c)}은 안 푼 것으로 두었습니다.`); await has('기록이 이미 있습니다.'); await type('input[name=wrong]', '');
  // 고치기
  await click('고치기', `${row} .btn`); await has('비상 공통수학1 변형 1 기록 고치기'); assert.equal(await value(), shown);
  await type('input[name=wrong]', at(a)); await click('비상 공통수학1 변형 1 고친 대로 저장', '#save'); await until('고침', () => mine()[0].wrong.length === 1);
  assert.ok((await past()).includes(name(a)), '하나면 20쪽 8번'); ok('고치기');

  // 오답분석
  const p = exam.problems.find((x) => x[0] === a), typeName = tb.types[p[2]][1], unit = tb.units[p[3]].split(' > ').at(-1);
  await click('오답분석', 'nav a'); await has('교과서변형', '#redo'); const redo = (await text('#redo')).replace(/\s+/g, ' ');
  assert.ok(redo.includes(`비상 공통수학1 변형 1 ${name(a)}`), redo); assert.ok((await text('#units')).includes(unit)); assert.ok((await text('.side')).includes('교과서변형'), '볼 자료');
  await click(name(a), '#redo .item'); await until('문제 글', () => js('!!document.querySelector("dialog .problem p")')); const box = await text('dialog'); assert.ok(box.includes(`비상 공통수학1 변형 1 ${name(a)}`)); assert.ok(!/NaN|twin|T:/.test(box)); await click('닫기', 'dialog button');
  const plain = (s) => s.replace(/\$[^$]*\$/g, '').replace(/\s+/g, '').slice(0, 6);
  assert.ok((await text('#wrong-types')).replace(/\s+/g, '').includes(plain(typeName)), typeName);
  await click('번호별', '.switch button'); await has(`비상 공통수학1 변형 1 ${name(a)}`, '#wrong-types');
  await photo('4_오답분석'); await fits('오답분석'); ok('오답분석: 틀린 번호, 단원, 유형, 볼 자료, 문제 글');

  // 유사문제: 그 변형은 '전에 틀린 문제'
  await js(`[...document.querySelectorAll('.type-box')].find((e) => e.innerText.includes(${JSON.stringify(name(a))})).querySelector('button').setAttribute('data-mine', '1')`);
  await click('', '.type-box button[data-mine]'); await until('유사문제 줄', () => js('document.querySelectorAll("#similar li").length > 0'));
  await js('[...document.querySelectorAll("main [role=tab]")].find((e) => e.innerText.startsWith("교과서"))?.click()'); await wait(300);
  for (let i = 0; i < 12 && !(await text('#similar')).includes('전에 틀린 문제') && await js('!!document.querySelector("#similar .count")'); i++) { await js('document.querySelector("#similar .count").closest("button").click()'); await wait(200); }
  assert.match((await text('#similar')).replace(/\s+/g, ' '), new RegExp(`비상 공통수학1 ${name(a)} 변형 1 난이도 \\S+?\\s*전에 틀린 문제`)); ok("유사문제: 같은 변형이 '전에 틀린 문제'로");

  // 월별 기록 보기: 다른 달 기록(시너지 12월)과 나란히
  await click('월별 기록 보기', '#months h2 button'); await wait(200); const month = Number(mine()[0].solved_on.slice(5, 7)), year = mine()[0].solved_on.slice(0, 4);
  await js(`[...document.querySelectorAll('.bars button')].find((e) => e.ariaLabel.startsWith('${year}년 ${month}월'))?.click()`); await wait(200);
  const log = (await text('.month-log')).replace(/\s+/g, ' '); assert.ok(log.includes(`비상 공통수학1 변형 1 ${name(a)}`) && !log.includes('문항 중'), log); await fits('월별'); ok('월별 기록 보기');

  // 학생을 바꿔도 그 책 그대로, 지우기와 되돌리기
  await click('오답입력', 'nav a'); await student('가상둘째'); await has('비상 공통수학1 변형 1 번호 넣기'); await student(ME); await has('지난 기록');
  await click('지우기', `${row} .btn`); await has('비상 공통수학1 변형 1', 'dialog'); await click('지우기', 'dialog button'); await until('지움', () => mine().length === 0); await click('되돌리기', '.toast button'); await until('되돌림', () => mine().length === 1);
  await click('지우기', `${row} .btn`); await click('지우기', 'dialog button'); await until('지움', () => mine().length === 0); assert.equal(saved().tracking_records.length, 1); ok('학생 바꾸기, 지우기, 되돌리기');
  // 다시 열어도 같은 자리, 시너지의 12-15 는 여전히 범위
  await open('/tracking', '비상 공통수학1 변형 1 번호 넣기'); await pick('자료', '시너지'); await type('input[name=wrong]', '12-15'); await has('이 범위로 셉니다: 12-15'); ok('다시 열기, 시너지 범위 그대로');
});
