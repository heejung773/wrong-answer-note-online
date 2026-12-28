'use client';

import { useState } from 'react';
import { CHOICE_NAME, CHOICES, examBase, examName, KIND_NAME, kindOf, needsChoice, parseExam, type ExamKind, type ExamSet } from '@/lib/tracking/exams';
import { GRADES } from '@/lib/tracking/settings';
import { recentExams } from './client';
import { Chip } from './parts';
import { choiceOf, useTracking } from './tracking-app';

type Item = ExamSet['list'][number];

/** 시험 고르기. 요즘 넣은 시험이 맨 앞. 내신은 학교 → 시험, 모의고사는 학년 → 연도 → 회차, 고3만 선택과목(그 학생에게 한 번 고르면 다음부터 저절로) */
export function ExamPicker({ kind, onPick }: { kind: ExamKind; onPick: (textbook: string) => void }) {
  const { exams, view, store, period, openKind } = useTracking(), set = exams[kind];
  const base = examBase(view.textbook), now = parseExam(view.textbook);
  const list = set && !('error' in set) ? set.list : [];
  // 이 컴퓨터에서 넣은 시험 + 이 학생이 전에 본 시험
  const used = [...recentExams(), ...store.sessions.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt)).map((s) => examBase(s.textbook))].filter((t) => kindOf(t) === kind);
  const recent = [...new Set(used)].flatMap((t) => list.find((e) => e.textbook === t) ?? []).slice(0, 4);
  const start = examName(now ? base : recent[0]?.textbook ?? '');
  const [school, setSchool] = useState(start?.school ?? ''), [grade, setGrade] = useState<string>(kind === 'mock' && start?.grade ? start.grade : period.grade), [year, setYear] = useState(start?.year);
  if (set && 'error' in set) return <div className="msg bad">{KIND_NAME[kind]} 자료를 읽지 못했습니다. {set.error} 시너지는 그대로 쓸 수 있습니다. <button type="button" className="btn plain small" onClick={() => openKind(kind)}>다시 받기</button></div>;
  if (!list.length) return <p className="muted">자료를 불러오는 중입니다.</p>;

  const pick = (textbook: string) => { const choice = needsChoice(textbook) ? choiceOf(store, view.studentId) : undefined; onPick(choice ? `${textbook}/${choice}` : textbook); };
  const chips = (label: string, items: Item[], name: (e: Item) => string) => items.length > 0 && <fieldset className="row" aria-label={label}>{items.map((e) => <Chip key={e.textbook} on={e.textbook === base} onClick={() => pick(e.textbook)}>{name(e)}</Chip>)}</fieldset>;
  const mine = list.filter((e) => e.title.school === school);
  const grades = [...new Set(mine.map((e) => e.title.grade!))].sort((a, b) => Number(b === period.grade) - Number(a === period.grade) || a.localeCompare(b));

  const rounds = list.filter((e) => e.title.grade === grade), years = [...new Set(rounds.map((e) => e.title.year))], shownYear = year && years.includes(year) ? year : years[0];

  return <>
    {recent.length > 0 && <div><p className="muted under">요즘 넣은 시험</p>{chips('요즘 넣은 시험', recent, (e) => e.title.short)}</div>}
    {kind === 'naesin' ? <>
      <label className="field"><span>학교</span><select id="school" value={school} onChange={(e) => setSchool(e.target.value)}>
        <option value="">학교를 골라 주세요</option>
        {[...new Set(list.map((e) => e.title.school!))].sort((a, b) => a.localeCompare(b, 'ko')).map((s) => <option key={s}>{s}</option>)}
      </select></label>
      {grades.map((g) => <div key={g}><p className="muted under">{school} {g}</p>{chips(`${school} ${g} 시험`, mine.filter((e) => e.title.grade === g), (e) => e.title.when)}</div>)}
    </> : <div><p className="muted under">학년</p>
      <fieldset className="row" aria-label="시험 학년">{GRADES.map((g) => <Chip key={g} on={g === grade} onClick={() => setGrade(g)}>{g}</Chip>)}</fieldset>
      <p className="muted under gap">연도와 회차{grade === '고1' && ' (3월은 중학교 범위라 없습니다)'}</p>
      <fieldset className="row" aria-label="연도">{years.map((y) => <Chip key={y} on={y === shownYear} onClick={() => setYear(y)}>{y}년</Chip>)}</fieldset>
      <div className="gap">{chips(`${shownYear}년 회차`, rounds.filter((e) => e.title.year === shownYear).toReversed(), (e) => e.title.when)}</div></div>}
    {now && needsChoice(base) && <div><p className="muted under">이 학생의 23-30번 선택과목{!now.choice && ' (한 번 고르면 다음부터 저절로 들어갑니다)'}</p>
      <fieldset className="row" aria-label="선택과목">{CHOICES.map((c) => <Chip key={c} on={c === now.choice} onClick={() => onPick(`${base}/${c}`)}>{CHOICE_NAME[c]}</Chip>)}</fieldset></div>}
  </>;
}
