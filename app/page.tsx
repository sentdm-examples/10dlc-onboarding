import type { Metadata } from 'next';
import { BoardView } from '@/components/BoardView';

export const metadata: Metadata = { title: { absolute: 'Status board | 10DLC onboarding' } };

export default function Page() {
  return <BoardView />;
}
