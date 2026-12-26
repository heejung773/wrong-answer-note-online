import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TRACKING_ON } from '@/lib/tracking/enabled';
import '@/lib/tracking/katex/katex.min.css';
import './tracking.css';

export const metadata: Metadata = { title: '오답추적 - 다산미래학원 온라인 오답노트', robots: { index: false, follow: false } };

export default function TrackingLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  if (!TRACKING_ON) notFound();
  return children;
}
