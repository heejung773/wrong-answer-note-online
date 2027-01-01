'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { openLine, PREVIEW_URL, TWIN_ORIGIN, type PreviewItem } from '@/lib/tracking/preview';

/** 지금 보고 있는 문항. 줄과 문제에 함께 표시한다. 누를 때마다 새로 만들어, 같은 줄을 다시 눌러도 그 문제로 돌아온다 */
export type At = { twin: string } | null;
type Props = { items: PreviewItem[]; /** 목록 이름. 바뀌면(탭을 옮기면) 문제를 맨 위부터 보인다 */ page?: string; at: At; onPick: (twin: string) => void; /** 트윈에 없는 번호 */ onMissing?: (twins: string[]) => void };

/** 문항 줄과 문제 미리보기를 나란히(좁으면 위아래로) */
export const WithView = ({ children, ...props }: Props & { children: ReactNode }) => <div className="with-view"><div className="lines">{children}</div><TwinView {...props} /></div>;

function TwinView(props: Props) {
  const [turn, setTurn] = useState(0);
  return <View key={turn} {...props} onAgain={() => setTurn(turn + 1)} />;
}

function View({ items, page, at, onPick, onMissing, onAgain }: Props & { onAgain: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null), line = useRef<ReturnType<typeof openLine>>(null);
  const [state, setState] = useState<'wait' | 'ready' | 'late'>('wait'), [height, setHeight] = useState<number>();
  const now = useRef({ items, onPick, onMissing });
  useEffect(() => { now.current = { items, onPick, onMissing }; });
  useEffect(() => {
    const twinOf = (no: number) => now.current.items.find((i) => i.no === no)?.twin;
    const mine = openLine(() => frame.current?.contentWindow ?? null, {
      late: () => setState('late'),
      news: (n) => {
        if (n.kind === 'ready') setState('ready');
        else if (n.kind === 'size') setHeight(n.height);
        else if (n.kind === 'missing') now.current.onMissing?.(n.nos.flatMap((no) => twinOf(no) ?? []));
        else { const twin = twinOf(n.no); if (twin) now.current.onPick(twin); }
      },
    });
    line.current = mine;
    const hear = (e: MessageEvent) => mine.receive(e);
    addEventListener('message', hear);
    return () => { removeEventListener('message', hear); mine.close(); };
  }, []);
  const before = useRef(page);
  useEffect(() => { line.current?.show(items, items.find((i) => i.twin === at?.twin)?.no ?? null, before.current !== page); before.current = page; }, [items, page, at]);

  return <section className="twin-view" aria-label="문제 미리보기">
    {state === 'late' ? <div className="ask">
      <p>문제를 보려면 트윈에 로그인해 주세요.</p>
      <div className="row"><a className="btn small" href={TWIN_ORIGIN} target="_blank" rel="noreferrer">트윈 열기</a><button type="button" className="btn small plain" onClick={onAgain}>다시 보기</button></div>
      <p className="muted">문제가 안 보여도 고르고 저장할 수 있습니다.</p>
    </div> : state === 'wait' && <p className="ask muted">문제를 불러오는 중입니다.</p>}
    <iframe ref={frame} src={PREVIEW_URL} title="문제 미리보기" hidden={state === 'late'} className={state === 'ready' ? '' : 'yet'} style={height ? { height } : undefined} />
  </section>;
}
