'use client';

import { useState } from 'react';
import { displayName, fullName, nameKey, nameProblem, promote, studentsIn, type Student } from '@/lib/tracking/records';
import { GRADES, type Grade } from '@/lib/tracking/settings';
import { light } from './client';
import { Card } from './parts';
import { Chooser, useTracking } from './tracking-app';

export function StudentsPage() {
  const { view, store, period, ask, write, guard, say, setDialog } = useTracking();
  const all = light(store), list = studentsIn(all, period);
  const records = (s: Student, year?: number) => store.counts.filter((c) => c.studentId === s.id && (!year || c.schoolYear === year)).reduce((n, c) => n + c.records, 0);

  const setGrade = (s: Student, grade: Grade) => guard(async () => {
    const n = records(s, view.year);
    if (n && !await ask('학년 고치기', `${fullName(s)} 학생의 ${view.year}학년도 학년을 ${grade}로 고칩니다. ${view.year}학년도 기록 ${n}번도 함께 ${grade} 기록이 됩니다. 해가 바뀌어 올라가는 것이면 아래 '새 학년도로 올리기'를 써 주세요.`, '고치기')) return;
    await write({ op: 'grade', id: s.id, schoolYear: view.year, grade });
    say(`${fullName(s)} 학생을 ${view.year}학년도 ${grade}로 고쳤습니다.`);
  });
  const drop = (s: Student) => guard(async () => {
    if (await ask('학생 빼기', `기록이 없는 ${fullName(s)} 학생을 목록에서 뺍니다.`, '빼기', true)) await write({ op: 'student-remove', id: s.id });
  });
  const up = () => guard(async () => {
    const { moved, graduated } = promote(all, view.year);
    if (!moved.length) { say('올릴 학생이 없습니다. 이미 올렸거나 모두 고3입니다.'); return; }
    if (!await ask(`${view.year + 1}학년도로 올리기`, `${moved.length}명을 한 학년씩 올립니다${graduated.length ? `(고3 ${graduated.length}명은 졸업이라 그대로)` : ''}. 지난 기록은 그대로 남습니다.`, '올리기')) return;
    await write({ op: 'promote', schoolYear: view.year }, { year: view.year + 1 });
    say(`${moved.length}명을 올렸습니다.`);
  });

  return <>
    <Card title="학년"><Chooser students={false} /></Card>
    <Card title={`${view.year}학년도 ${view.grade} 학생`} right={`${list.length}명`}>
      <AddStudent key={`${view.mode}${view.year}${view.grade}`} />
      {list.length ? <table className="stack"><thead><tr><th>이름</th><th className="n">기록</th><th>학년</th><th aria-label="고치기와 빼기" /></tr></thead><tbody>{list.map((s) => <tr key={s.id}>
        <td><b>{fullName(s)}</b></td><td className="n" data-name="기록">{records(s, view.year)}번</td>
        <td><select value={view.grade} aria-label={`${fullName(s)} 학년`} onChange={(e) => setGrade(s, e.target.value as Grade)}>{GRADES.map((g) => <option key={g}>{g}</option>)}</select></td>
        <td className="n"><button type="button" className="btn plain small" onClick={() => setDialog(<Rename student={s} />)}>이름 고치기</button>{!records(s) && <> <button type="button" className="btn danger small" onClick={() => drop(s)}>빼기</button></>}</td></tr>)}</tbody></table>
        : <p className="muted">아직 학생이 없습니다. 이름을 적고 넣어 주세요.</p>}
    </Card>
    {store.students.some((s) => s.grades[view.year]) && <Card title="새 학년도로 올리기">
      <p>{view.year}학년도 학생을 {view.year + 1}학년도로 한 학년씩 올립니다. {view.year}학년도 기록은 그대로 남아 따로 볼 수 있습니다.</p>
      <button type="button" className="btn" onClick={up}>{view.year + 1}학년도로 올리기</button></Card>}
  </>;
}

/** 이름만 적는다. 같은 이름이 이미 있을 때만 구분할 말 칸이 나온다. */
function AddStudent() {
  const { view, store, write, say, busy, leaveEntry } = useTracking();
  const [name, setName] = useState(''), [tag, setTag] = useState(''), [bad, setBad] = useState('');
  const all = light(store), twin = all.students.some((s) => s.key === nameKey(name));
  async function add() {
    const label = twin ? tag : '', problem = nameProblem(all, name, undefined, label);
    if (problem) { setBad(problem); return; }
    if (!await leaveEntry()) return;
    const id = crypto.randomUUID();
    try {
      await write({ op: 'student-add', id, name: displayName(name), tag: displayName(label), schoolYear: view.year, grade: view.grade }, { studentId: id });
      setName(''); setTag(''); setBad('');
      say(`${fullName({ name: displayName(name), tag: displayName(label) })} 학생을 ${view.year}학년도 ${view.grade}에 넣었습니다.`);
    } catch (error) { setBad(`넣지 못했습니다. ${error instanceof Error ? error.message : ''}`); }
  }
  return <div>
    <form className="row" onSubmit={(e) => { e.preventDefault(); void add(); }}>
      <input type="text" className="grow" value={name} placeholder="학생 이름" aria-label="새 학생 이름" autoComplete="off" onChange={(e) => { setName(e.target.value); setBad(''); }} />
      {twin && <input type="text" className="grow" value={tag} placeholder="구분할 말 예) 도농" aria-label="구분할 말" autoComplete="off" onChange={(e) => { setTag(e.target.value); setBad(''); }} />}
      <button className="btn" disabled={busy}>{view.grade}에 넣기</button></form>
    {twin && !bad && <div className="msg note gap">같은 이름의 학생이 이미 있습니다. 다른 학생이면 구분할 말을 적어 주세요. 오답노트에는 이름만 나옵니다.</div>}
    {bad && <div className="msg bad gap" role="alert">{bad}</div>}
  </div>;
}

function Rename({ student: s }: { student: Student }) {
  const { store, write, setDialog } = useTracking();
  const [name, setName] = useState(s.name), [tag, setTag] = useState(s.tag ?? ''), [bad, setBad] = useState('');
  async function save() {
    const problem = nameProblem(light(store), name, s.id, tag);
    if (problem) { setBad(problem); return; }
    try { await write({ op: 'student-rename', id: s.id, rev: s.rev, name: displayName(name), tag: displayName(tag) }); setDialog(null); } catch (error) { setBad(error instanceof Error ? error.message : '고치지 못했습니다.'); }
  }
  return <form className="in" onSubmit={(e) => { e.preventDefault(); void save(); }}><h2>이름 고치기</h2>
    <label className="field"><span>이름</span><input type="text" value={name} onChange={(e) => setName(e.target.value)} /></label>
    <label className="field"><span>구분할 말 (같은 이름이 있을 때만)</span><input type="text" value={tag} placeholder="예) 도농" onChange={(e) => setTag(e.target.value)} /></label>
    {bad && <div className="msg bad" role="alert">{bad}</div>}
    <div className="row"><button type="button" className="btn plain" data-close onClick={() => setDialog(null)}>그만두기</button><button className="btn main">고치기</button></div></form>;
}
