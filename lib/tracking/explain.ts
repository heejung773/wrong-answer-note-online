/** 판정의 까닭을 쉬운 말로. */
import type { TypeResult } from './judge.ts';
import { SETTINGS, type Settings } from './settings.ts';

export function reason(t: TypeResult, set: Settings = SETTINGS): string {
  const last = t.events.slice(-10);
  const wrong = last.filter((e) => e.result === 'wrong'), retry = last.filter((e) => e.result === 'retry');
  const easy = [...wrong, ...retry].filter((e) => e.problem.difficulty === '하').length;
  const what = [wrong.length && `틀림 ${wrong.length}`, retry.length && `세모 ${retry.length}`].filter(Boolean).join(', ') || '모두 맞음';
  const base = `${t.events.length > 10 ? '최근 10문항' : `${last.length}문항`} 중 ${what}${easy ? `(쉬운 문제 ${easy}개 포함)` : ''}.`;
  if (t.state === 'weak') {
    return base + (t.relapsed ? ' 해결했다가 다시 틀리기 시작했습니다.' : '') + (t.attempts < set.sureAttempts ? ' 아직 푼 문항이 적어 더 풀려 보면 확실해집니다.' : '');
  }
  if (t.state === 'improving') return `약함이 된 뒤 맞힌 문항이 쌓이고 있습니다. ${base}`;
  if (t.state === 'watch') return base + (t.changes.some((c) => c.to === 'resolved') ? ' 해결했던 유형을 다시 틀렸습니다.' : ' 조금 더 풀려 보고 판단합니다.');
  if (t.state === 'resolved') return `약했지만 이어서 맞혀 해결로 봅니다. ${base}`;
  if (t.state === 'unknown') return `${t.attempts}문항만 풀어 아직 모릅니다.`;
  return base;
}
