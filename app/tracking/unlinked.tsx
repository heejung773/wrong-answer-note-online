'use client';

import { useState } from 'react';
import { fullName, nameKey } from '@/lib/tracking/records';
import type { Unlinked as Left } from '@/lib/tracking/server/link';
import { FIRST_SCHOOL_YEAR, GRADES, type Grade } from '@/lib/tracking/settings';
import { Pick, shortDate } from './parts';
import { useTracking } from './tracking-app';

const WHY: Record<Left['why'], string> = { grade: '학년이 적혀 있지 않습니다.', same: '같은 이름의 학생이 둘입니다.', removed: '목록에서 뺀 학생입니다.' };

/** 오답노트 기록 가운데 어느 학생 것인지 정하지 못한 것. 한 번 골라 주면 그 이름은 다음부터 저절로 이어진다 */
export function Unlinked() {
  const { links, setDialog } = useTracking(), n = links.left.reduce((sum, x) => sum + x.notes, 0);
  return n > 0 && <div className="msg note links">이어지지 않은 오답노트 기록 {n}건 <button type="button" className="btn small plain" onClick={() => setDialog(<Choose />)}>학생 고르기</button></div>;
}

function Choose() {
  const { links, setDialog } = useTracking();
  return <div className="in"><h2>이어지지 않은 오답노트 기록</h2>
    {links.left.map((x) => <One key={x.key} left={x} />)}
    {!links.left.length && <p className="muted">모두 정했습니다.</p>}
    <div className="row"><button type="button" className="btn plain" data-close onClick={() => setDialog(null)}>닫기</button></div></div>;
}

function One({ left: x }: { left: Left }) {
  const { store, linkNotes, say } = useTracking();
  const [student, setStudent] = useState(x.studentId ?? (x.why === 'grade' ? 'new' : '')), [grade, setGrade] = useState(''), [busy, setBusy] = useState(false), [bad, setBad] = useState('');
  const same = (name: string) => nameKey(name) === nameKey(x.name);
  const people = store.students.toSorted((a, b) => Number(same(b.name)) - Number(same(a.name)) || a.name.localeCompare(b.name, 'ko'));
  const needGrade = x.needGrade && student !== 'skip';
  async function save() {
    setBusy(true); setBad('');
    try {
      const { left } = await linkNotes({ key: x.key, student, ...(needGrade ? { grade: grade as Grade } : {}) });
      if (!left.some((y) => y.key === x.key)) say(student === 'skip' ? '잇지 않기로 했습니다.' : `${x.name} 오답노트 ${x.notes}건을 이었습니다.`);
    } catch (error) { setBad(error instanceof Error ? error.message : '잇지 못했습니다.'); } finally { setBusy(false); }
  }
  return <section className="left-one"><p><b>{x.name}</b> <span className="muted">{x.from === x.to ? shortDate(x.from) : `${shortDate(x.from)} - ${shortDate(x.to)}`} · {x.notes}건 {x.numbers}문항 · {WHY[x.why]}</span></p>
    <div className="pair">
      <Pick label="학생" name={`${x.name} 이을 학생`} value={student} onChange={setStudent} options={[
        ...people.map((s) => ({ value: s.id, label: fullName(s) })), ...(x.past ?? []).map((s) => ({ value: s.id, label: `${s.name} · ${FIRST_SCHOOL_YEAR - 1}년 학생` })), ...(x.why === 'same' ? [] : [{ value: 'new', label: '새 학생으로 넣기' }]), { value: 'skip', label: '잇지 않기' }]} />
      {needGrade && <Pick label="학년" name={`${x.name} 학년`} value={grade} onChange={setGrade} options={GRADES.map((g) => ({ value: g, label: g }))} />}
    </div>
    {bad && <div className="msg bad" role="alert">{bad}</div>}
    <button type="button" className="btn small" disabled={busy || !student || (needGrade && !grade)} onClick={() => void save()}>정하기</button>
  </section>;
}
