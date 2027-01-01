'use client';

/** 유형의 처방(왜 틀리나·먼저 볼 것·풀이 첫 단추). 2027-01-01 선생님 말씀으로 오답분석 화면에서는 뺐다. 다시 넣을 때는 type-list.tsx 의 칸 안에 <Rx code={t.code} /> */
import { useState } from 'react';
import { shortUnit } from '@/lib/tracking/catalog';
import type { Books } from './client';
import { PrescriptionBody } from './parts';
import { useTracking } from './tracking-app';

const typeInfo = (books: Books, code: string) => [...books.values()].map((b) => b.catalog.types.get(code)).find(Boolean);

/** 접어 둔다. 처방이 없는 유형은 자리도 없다. */
export function Rx({ code }: { code: string }) {
  const { books } = useTracking(), [open, setOpen] = useState(false);
  const rx = typeInfo(books, code)?.prescription;
  if (!rx) return null;
  const before = rx.before.flatMap((c) => { const b = typeInfo(books, c); return b ? [{ name: b.name, unit: shortUnit(b.unit) }] : []; });
  return <details className="rx" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}><summary>처방 <span className="more" /></summary><div className="inner">{open && <PrescriptionBody rx={rx} before={before} />}</div></details>;
}
