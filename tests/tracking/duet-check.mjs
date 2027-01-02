/** 듀엣 시험(2027-01-02)에서 나온 흠을 화면에서 눌러 확인: node tests/tracking/duet-check.mjs (1분쯤) */
import assert from 'node:assert/strict';
import { screen, until, wait } from './quick.mjs';

const CM1 = 'synergy-common-math-1', GO = 'gojaengi-common-math-1', uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const people = [['가상하나', '고1'], ['가상둘', '고1'], ['가상셋', '고2'], ['가상넷', '고1']];
let made = 100;
const record = (who, date, textbook, wrong, solved = wrong) => ({ id: uid(++made), student_id: uid(who), rev: 1, solved_on: date, school_year: 2027, grade: people[who - 1][1], textbook, solved, wrong, retry: [], skipped: [], ticked: null, method: 'typed', content_hash: `h${made}`, created_at: `${date}T01:00:${String(made % 60).padStart(2, '0')}Z`, updated_at: null });
const db = {
  tracking_students: people.map(([name], i) => ({ id: uid(i + 1), name, tag: '', name_key: name, tag_key: '', rev: 1, created_at: '2027-01-01T00:00:00Z', updated_at: null })),
  tracking_grades: people.map(([, grade], i) => ({ student_id: uid(i + 1), school_year: 2027, grade })),
  tracking_records: [
    record(1, '2027-01-03', CM1, [3, 14, 160]), record(1, '2027-01-03', GO, [53, 79]), record(1, '2027-01-04', 'synergy-common-math-2', [58]),
    record(2, '2027-01-03', CM1, [3]), record(2, '2027-01-05', CM1, [], [3]), record(2, '2027-01-03', GO, [53]),
    record(3, '2027-01-03', 'synergy-algebra', [5]),
    record(4, '2027-01-03', CM1, [3]), record(4, '2027-01-05', CM1, [], [3]),
  ],
};
let failed = 0;
const only = process.argv[2];
await screen({ db }, async ({ js, text, has, click, type, pick, picked, student, open, fits, size, cdp, prompts, db: now }) => {
  /** 하나가 안 되어도 나머지를 본다(고치기 전 코드와 견주려고) */
  const step = async (name, run) => { if (only && !name.startsWith(only)) return; try { await run(); console.log(`  통과 ${name}`); } catch (e) { failed++; console.log(`  실패 ${name}: ${e.message.slice(0, 700)}`); await js(`document.querySelector('dialog[open] [data-close]')?.click()`); } };
  const tab = async (hash, words) => { await js(`location.hash = '${hash}'`); await has(words); };
  const offs = () => js('[...document.querySelectorAll("[aria-label=\\"볼 자료\\"] label")].filter((e) => !e.querySelector("input").checked).map((e) => e.innerText.trim()).join()');
  const flip = (name) => click(name, '[aria-label="볼 자료"] label');
  const asks = () => js(`document.querySelector('dialog[open] h2')?.innerText ?? ''`);
  const label = () => text('.subjects > span');
  const fresh = async (who, hash = 'weak') => { await js(`localStorage.removeItem('tracking-view')`); await open(`/tracking?${Math.random()}#${hash}`, '학년'); await until('목록', async () => !!(await picked('학생'))); if ((await picked('학년')).slice(0, 2) !== people.find((p) => p[0] === who)[1]) await pick('학년', people.find((p) => p[0] === who)[1]); await student(who); };

  await step('1 끈 자료는 그 학생을 보는 동안만', async () => {
    await js(`localStorage.setItem('tracking-use', '{"off":["gojaengi"]}')`); await fresh('가상하나'); await has('볼 자료');
    assert.equal(await offs(), '', '옛 값을 읽지 않는다'); assert.equal(await js(`localStorage.getItem('tracking-use')`), null);
    await flip('고쟁이'); assert.equal(await offs(), '고쟁이');
    await click('공통수학2', '[role=tab]'); await click('공통수학1', '[role=tab]'); assert.equal(await offs(), '고쟁이', '과목을 바꿔도 그대로');
    await tab('record', '지난 기록'); await tab('weak', '볼 자료'); assert.equal(await offs(), '고쟁이', '다른 화면에 다녀와도 그대로');
    await student('가상둘'); assert.equal(await offs(), ''); await student('가상하나'); assert.equal(await offs(), '', '돌아와도 켜져 있다');
    await flip('고쟁이'); await cdp('Page.reload'); await wait(1500); await has('볼 자료'); assert.equal(await offs(), '', '새로 열면 켜진다');
  });
  await step('2 꺼서 안 보이는 것과 다 맞힌 것을 가름', async () => {
    await fresh('가상둘'); assert.equal(await label(), '틀린 문제'); await flip('고쟁이');
    await has('켜 둔 자료에는 남은 틀린 문제가 없습니다.', '#redo'); assert.equal(await label(), '켜 둔 자료의 틀린 문제'); await fits('자료 끔');
    await student('가상넷'); await has('남은 틀린 문제가 없습니다.', '#redo'); assert.ok(!(await text()).includes('켜 둔'));
  });
  await step('3 학년이 다른 학생으로 바꾸면 시험을 비움', async () => {
    await fresh('가상하나', 'record'); await pick('자료', '모의고사'); await pick('시험 연도', '2026'); await pick('회차', '6월'); await has('고1 2026 6월 학평 번호 넣기');
    await student('가상둘'); await has('고1 2026 6월 학평 번호 넣기'); // 같은 학년: 그대로
    await pick('학년', '고2'); await until('가상셋', async () => (await picked('학생')) === '가상셋');
    assert.equal(await js('!!document.getElementById("entry")'), false, '시험이 비었다'); assert.deepEqual([await picked('시험 학년'), await picked('회차')], ['고2', '고르기']);
    await pick('시험 학년', '고3'); await pick('시험 연도', '2026'); await pick('회차', '9월'); await pick('선택과목', '확률과 통계'); await has('고3 2026 9월 모평 번호 넣기'); // 일부러 고른 것은 된다
    await cdp('Page.reload'); await wait(1500); await until('새로 고쳐도 그대로', async () => (await picked('시험 학년')) === '고3' && (await picked('회차')) === '9월 모평');
    await pick('자료', '내신'); await pick('학교', '동화고'); await pick('시험', '고2 2026 1중간'); await has('동화고2 2026 1중간 번호 넣기');
    await pick('학년', '고1'); await until('고1 학생', async () => (await picked('학생')) !== '가상셋'); assert.equal(await js('!!document.getElementById("entry")'), false); assert.equal(await picked('학교'), '고르기');
  });
  await step('4 골라 둔 유사문제는 묻고 나서 지움', async () => {
    const chosen = async () => Number((await text('.pick-bar b')) || 0), blocks = () => js(`(() => { const e = new Event('beforeunload', { cancelable: true }); dispatchEvent(e); return e.defaultPrevented; })()`);
    const openOne = async () => { await click('유사문제 풀기', '.type-head button'); await until('유사문제', () => js(`document.querySelectorAll('#similar li input').length > 3`)); };
    await fresh('가상하나'); await openOne(); assert.equal(await chosen(), 3); assert.equal(await blocks(), false);
    await student('가상둘'); await student('가상하나'); assert.equal(await chosen(), 0); // 저절로 골라진 것뿐: 묻지 않는다
    await openOne(); await js(`[...document.querySelectorAll('#similar li input')].find((e) => !e.checked).click()`); await wait(100); assert.equal(await chosen(), 4);
    await tab('record', '지난 기록'); await tab('weak', '유사문제 풀기'); assert.equal(await chosen(), 4, '오답입력에 다녀와도 남는다');
    await click('공통수학2', '[role=tab]'); await wait(200); await click('공통수학1', '[role=tab]'); await wait(200); assert.equal(await chosen(), 4, '다른 과목에 다녀와도 남는다');
    assert.equal(await blocks(), true, '새로 고칠 때 브라우저가 묻는다');
    await pick('학생', '가상둘'); await until('물음', async () => (await asks()) === '고른 유사문제가 있습니다'); await click('그만두기'); assert.deepEqual([await picked('학생'), await chosen()], ['가상하나', 4]);
    await pick('학년', '고2'); await until('물음', async () => (await asks()) === '고른 유사문제가 있습니다'); await click('그만두기');
    await tab('record', '번호 넣기'); await type('input[name=wrong]', '7'); await pick('학생', '가상둘'); await until('둘 다 물음', async () => (await asks()) === '적던 번호와 고른 유사문제가 있습니다'); await click('그만두기'); await type('input[name=wrong]', '');
    await tab('weak', '유사문제 풀기'); await click('저장만'); await has('만든 유사문제지'); assert.deepEqual([await chosen(), await blocks(), now().tracking_sheets[0].items.length], [0, false, 4]);
    await student('가상둘'); await student('가상하나'); // 저장한 뒤에는 묻지 않는다
    await openOne(); await js(`[...document.querySelectorAll('#similar li input')].find((e) => e.checked).click()`); await wait(100);
    prompts.length = 0; await click('오답노트 만들기', '#redo button'); await until('물음', async () => (await asks()) === '고른 유사문제가 있습니다'); await click('지우고 옮기기'); await until('만들기 화면', () => js(`location.pathname === '/'`)); await wait(300); assert.deepEqual(prompts, [], '브라우저가 또 묻지 않는다');
  });
  await step('5 적기 전에는 맞음이라고 하지 않음', async () => {
    await fresh('가상하나', 'record'); await pick('자료', '모의고사'); await pick('시험 연도', '2026'); await pick('회차', '6월'); await has('번호 넣기', '#entry');
    const blank = async () => { assert.equal(await js('!!document.querySelector("#entry .counts")'), false); assert.ok(!/맞음/.test(await text('#entry .grid'))); assert.equal(await js('document.querySelector(".cell").ariaLabel'), '1번'); };
    await blank(); await fits('시험 적기 전');
    await type('input[name=wrong]', '9, 12'); await has('틀림 2', '.counts'); assert.equal(await js('document.querySelector(".cell").ariaLabel'), '1번 맞음');
    await type('input[name=wrong]', ''); await blank(); await click('', '.cell[aria-label^="5번"]'); await has('틀림 1', '.counts'); // 칸을 눌러도 넣어진다
    await type('input[name=wrong]', '9, 12'); await click('', '#save'); await has('방금 저장한 기록'); await blank();
    const r = now().tracking_records.at(-1); assert.deepEqual([r.textbook, r.solved.length, r.wrong, r.skipped], ['mock/고1_2026-06_학평', 30, [9, 12], []]);
    await js(`document.querySelector('input[name=all-right]').click()`); await has('틀림 0', '.counts');
    await student('가상둘'); await js(`document.querySelector('input[name=all-right]').click()`); await click('', '#save'); await has('방금 저장한 기록'); assert.deepEqual([now().tracking_records.at(-1).solved.length, now().tracking_records.at(-1).wrong], [30, []]); await blank();
    await click('고치기', '.past button'); await has('기록 고치기'); await has('맞음', '.counts'); await click('고치기 그만두기');
  });
  await step('6·7 안내 글', async () => {
    await fresh('가상하나', 'record'); await pick('자료', '고쟁이'); await pick('과목', '공통수학1'); await type('input[name=wrong]', '53, 519'); await wait(200); assert.match(await text('#entry'), /519번\(1문항\)은 유형 정보가 없어 유사문제 풀기에는 나오지 않습니다\./); await type('input[name=wrong]', '');
    await pick('자료', '모의고사'); await pick('시험 연도', '2026'); await pick('회차', '9월'); await type('input[name=wrong]', '3'); await click('', '#save'); await has('방금 저장한 기록');
    await js(`(() => { const e = document.getElementById('date'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, '2027-06-01'); e.dispatchEvent(new Event('input', { bubbles: true })); })()`); await type('input[name=wrong]', '3'); await has('이 시험은 2027.'); await type('input[name=wrong]', '');
    await pick('시험 학년', '고3'); await pick('시험 연도', '2026'); await pick('회차', '9월'); await pick('선택과목', '기하'); await type('input[name=wrong]', '28'); await has('23-30번은 유형 자료가 없어 오답분석에는 나오지 않습니다.'); await type('input[name=wrong]', '');
    await size(390); await fits('안내');
  });
});
console.log(failed ? `${failed}가지 실패` : '모두 통과');
process.exit(failed ? 1 : 0);
