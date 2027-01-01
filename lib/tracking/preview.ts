/**
 * 유사문제 미리보기: 트윈의 preview.html 을 iframe 하나로 두고 쪽지(postMessage)로 이야기한다. 문제와 수식은 트윈이 그린다.
 * 보내는 것은 문항 번호와 트윈 문항 이름뿐이다(학생 이름·학년·문제지 이름은 보내지 않음). 트윈 주소로만 보내고, 그 iframe 에서 온 것만 받는다.
 */
import type { SheetItem } from './sheets.ts';

const TWIN = (process.env.NEXT_PUBLIC_TWIN_URL || 'https://twin.kangmath.com').replace(/\/+$/, '');
export const TWIN_ORIGIN = new URL(TWIN).origin;
export const PREVIEW_URL = `${TWIN}/preview.html`;
/** 저장한 문제지를 바로 인쇄 화면으로 여는 주소. 문제지 이름표(id)만 넣는다 */
export const printUrl = (id: string) => `${TWIN}/find.html?sheet=${id}&print=1`;
/** 이만큼 기다려도 트윈이 준비됐다고 하지 않으면 로그인이 풀렸거나 꺼진 것으로 본다 */
export const READY_MS = 5000;
/** 트윈이 한 번에 받는 문항 수(트윈 find-core.js readItems). 넘으면 하나도 그리지 않으므로 화면에 펴는 줄도 여기까지 */
export const VIEW_MAX = 150;
/** 빈 목록일 때 트윈 쪽 높이는 둘레 여백뿐이다(12~20px) */
const EMPTY_HEIGHT = 40, EMPTY_MS = 800;
/** 트윈은 누른 문제로 부드럽게 굴러간다. 방금(MOVE_MS 안) 눌렀으면 그 움직임이 끝날 때까지(STOP_MS) 비워 둔다. 아니면 새 목록에서도 이어서 굴러간다 */
const MOVE_MS = 3500, STOP_MS = 700;

/** 한 번에 펴는 줄: 묶음마다 앞의 first 줄 → 따로 넣을 줄(extra) → 더 편 줄 차례로 max 까지 채운다 */
export function fitRows<T>(groups: { list: T[]; extra: T[] }[], first: number, max = VIEW_MAX): T[][] {
  let room = max - groups.reduce((n, g) => n + Math.min(first, g.list.length), 0);
  const take = (want: number) => { const n = Math.max(0, Math.min(want, room)); room -= n; return n; };
  const extra = groups.map((g) => g.extra.slice(0, take(g.extra.length)));
  return groups.map((g, i) => [...g.list.slice(0, first + take(g.list.length - first)), ...extra[i]]);
}

export type PreviewItem = Pick<SheetItem, 'no' | 'twin' | 'parent' | 'subject'>;
type News = { kind: 'ready' } | { kind: 'size'; height: number } | { kind: 'missing'; nos: number[] } | { kind: 'pick'; no: number };
type Got = { origin: string; source: unknown; data: unknown };
type Frame = { postMessage: (message: unknown, targetOrigin: string) => void };

const isNo = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;
/** 우리 iframe 의 트윈이 보낸 약속된 쪽지만. 나머지는 null */
export function readNews({ origin, source, data }: Got, frame: unknown, twin = TWIN_ORIGIN): News | null {
  if (origin !== twin || !frame || source !== frame || typeof data !== 'object' || !data) return null;
  const m = data as Record<string, unknown>;
  if (m.type === 'twin-preview-ready') return m.v === 1 ? { kind: 'ready' } : null;
  if (m.type === 'twin-preview-size') return typeof m.height === 'number' && m.height > 0 && Number.isFinite(m.height) ? { kind: 'size', height: Math.ceil(m.height) } : null;
  if (m.type === 'twin-preview-missing') return Array.isArray(m.nos) ? { kind: 'missing', nos: m.nos.filter(isNo) } : null;
  if (m.type === 'twin-preview-pick') return isNo(m.no) ? { kind: 'pick', no: m.no } : null;
  return null;
}

/** 보낼 쪽지. 받은 것에 다른 칸이 더 있어도 네 칸만 옮겨 적는다 */
export const showMessage = (items: PreviewItem[], focus: number | null) =>
  ({ type: 'twin-preview-show', v: 1, items: items.map(({ no, twin, parent, subject }) => ({ no, twin, parent, subject })), focus });

/** 트윈과의 줄 하나. 준비되기 전에 보낸 것은 마지막 것만 두었다가 준비되면 보낸다. */
export function openLine(frame: () => Frame | null, on: { news: (n: News) => void; late: () => void }, { twin = TWIN_ORIGIN, wait = READY_MS } = {}) {
  let ready = false, last: ReturnType<typeof showMessage> | undefined;
  const timer = setTimeout(on.late, wait);
  let drawn = 0, moved = -Infinity, clearing: ReturnType<typeof setTimeout> | undefined;
  const send = () => { clearTimeout(clearing); clearing = undefined; if (ready && last) { drawn = last.items.length; if (last.focus !== null) moved = Date.now(); frame()?.postMessage(last, twin); } };
  return {
    /** fresh = 다른 목록으로 바꿈: 트윈에는 '맨 위로' 쪽지가 없어, 한 번 비워 굴러간 자리를 처음으로 돌린 뒤 보낸다 */
    show(items: PreviewItem[], focus: number | null, fresh = false) {
      last = showMessage(items, focus);
      if (fresh && ready && drawn && !clearing) { frame()?.postMessage(showMessage([], null), twin); clearing = setTimeout(send, EMPTY_MS); }
      else if (!clearing) send();
    },
    receive(event: Got) {
      const news = readNews(event, frame(), twin);
      if (!news) return;
      if (news.kind === 'ready') { ready = true; clearTimeout(timer); }
      else if (clearing && news.kind !== 'pick') { if (news.kind === 'size' && news.height < EMPTY_HEIGHT) { if (Date.now() - moved > MOVE_MS) send(); else { moved = -Infinity; clearTimeout(clearing); clearing = setTimeout(send, STOP_MS); } } return; } // 비운 동안의 높이는 쓰지 않는다
      on.news(news);
      if (news.kind === 'ready') send();
    },
    close() { clearTimeout(timer); clearTimeout(clearing); ready = false; },
  };
}
