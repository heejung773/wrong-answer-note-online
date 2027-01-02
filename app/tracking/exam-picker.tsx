'use client';

import { useState } from 'react';
import { CHOICE_NAME, CHOICES, examBase, examName, KIND_NAME, needsChoice, parseExam, type ExamKind, type ExamSet } from '@/lib/tracking/exams';
import { BOOKS } from '@/lib/tracking/books';
import { GRADES } from '@/lib/tracking/settings';
import { parseTextbook, SET_NAME, SETS, textbookChoices, textbookId, type Textbook } from '@/lib/tracking/textbooks';
import { Pick } from './parts';
import { choiceOf, useTracking } from './tracking-app';

type Item = ExamSet['list'][number];
const option = (label: string) => ({ value: label, label });

/** 시험 고르기. 내신은 학교 → 시험, 모의고사는 학년 → 연도 → 회차, 고3만 선택과목(그 학생에게 한 번 고르면 다음부터 저절로) */
export function ExamPicker({ kind, onPick }: { kind: ExamKind; onPick: (textbook: string) => void }) {
  const { exams, view, store, period, openKind } = useTracking(), set = exams[kind];
  const base = examBase(view.textbook), now = parseExam(view.textbook);
  const list = set && !('error' in set) ? set.list : [];
  // 처음에 골라지는 학교·연도: 이 학생이 마지막에 넣은 시험의 것. 모의고사 학년은 늘 학생의 학년
  const last = store.sessions.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt)).map((s) => examBase(s.textbook)).find((t) => list.some((e) => e.textbook === t && (kind === 'naesin' || e.title.grade === period.grade)));
  const start = examName(now ? base : last ?? '');
  const [own, setOwn] = useState({ school: start?.school ?? '', grade: (kind === 'mock' && start?.grade ? start.grade : period.grade) as string, year: start?.year });
  // 시험이 골라져 있으면 그 시험의 학교·학년·연도를, 아니면 고르던 것을 보인다
  const chosen = list.find((e) => e.textbook === base)?.title, school = chosen?.school ?? own.school, grade = kind === 'mock' && chosen?.grade ? chosen.grade : own.grade;
  if (set && 'error' in set) return <div className="msg bad">{KIND_NAME[kind]} 자료를 읽지 못했습니다. {set.error} 시너지는 그대로 쓸 수 있습니다. <button type="button" className="btn plain small" onClick={() => openKind(kind)}>다시 받기</button></div>;
  if (!list.length) return <p className="muted">자료를 불러오는 중입니다.</p>;
  if (kind === 'tb') return <TextbookPicker list={list} now={parseTextbook(view.textbook)} onPick={onPick} />;

  const pick = (textbook: string) => { const choice = needsChoice(textbook) ? choiceOf(store, view.studentId) : undefined; onPick(choice ? `${textbook}/${choice}` : textbook); };
  /** 학교·학년·연도를 바꾸면 골랐던 시험은 비운다(화면의 고르기와 번호 넣는 시험이 어긋나지 않게) */
  const narrow = (next: Partial<typeof own>) => { setOwn({ school, grade, year, ...next }); if (chosen) onPick(kind); };
  const items = (from: Item[], name: (e: Item) => string, group?: (e: Item) => string) => from.map((e) => ({ value: e.textbook, label: name(e), group: group?.(e) }));
  const rounds = list.filter((e) => e.title.grade === grade), years = [...new Set(rounds.map((e) => e.title.year))], want = chosen?.year ?? own.year, year = want && years.includes(want) ? want : years[0];
  const mine = list.filter((e) => e.title.school === school).toSorted((a, b) => Number(b.title.grade === period.grade) - Number(a.title.grade === period.grade) || a.title.grade!.localeCompare(b.title.grade!));

  return <>
    {kind === 'naesin' ? <>
      <Pick label="학교" value={school} options={[...new Set(list.map((e) => e.title.school!))].sort((a, b) => a.localeCompare(b, 'ko')).map(option)} onChange={(s) => narrow({ school: s })} />
      {school && <Pick label="시험" value={base} options={items(mine, (e) => `${e.title.grade} ${e.title.when}`, (e) => `${school} ${e.title.grade}`)} onChange={pick} />}
    </> : <>
      <div className="pair">
        <Pick label="시험 학년" value={grade} options={GRADES.map(option)} onChange={(g) => narrow({ grade: g })} />
        <Pick label="시험 연도" value={String(year)} options={years.map((y) => option(String(y)))} onChange={(y) => narrow({ year: Number(y) })} />
      </div>
      <Pick label="회차" value={base} options={items(rounds.filter((e) => e.title.year === year).toReversed(), (e) => e.title.when)} onChange={pick} />
    </>}
    {now && needsChoice(base) && <Pick label="23-30번 선택과목" name="선택과목" value={now.choice ?? ''} options={CHOICES.map((c) => ({ value: c, label: CHOICE_NAME[c] }))} onChange={(c) => onPick(`${base}/${c}`)} />}
  </>;
}

/** 과목 → 출판사 → 변형 1·변형 2·원본. 고르는 대로 바로 그 책이 열린다 */
function TextbookPicker({ list, now, onPick }: { list: Item[]; now: Textbook | null; onPick: (textbook: string) => void }) {
  const { subjects, pubsOf } = textbookChoices(list.map((e) => e.textbook), BOOKS.map((b) => b.subject));
  const at = now ?? { subject: '', pub: '', set: SETS[0] };
  const go = (next: Partial<Textbook>) => { const t = { ...at, ...next }, pubs = pubsOf(t.subject); onPick(textbookId({ ...t, pub: pubs.includes(t.pub) ? t.pub : pubs[0] })); };
  return <>
    <Pick label="과목" value={at.subject} options={subjects.map(option)} onChange={(subject) => go({ subject })} />
    <div className="pair">
      <Pick label="출판사" value={at.pub} options={pubsOf(at.subject).map(option)} onChange={(pub) => go({ pub })} />
      <Pick label="푼 것" value={at.set} options={SETS.map((s) => ({ value: s, label: SET_NAME[s] }))} onChange={(s) => go({ set: s as Textbook['set'] })} />
    </div>
  </>;
}
