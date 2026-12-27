import type { Metadata } from 'next';
import { BoardView } from '@/components/BoardView';

export const metadata: Metadata = { title: 'Status board' };

export default function Page() {
  return <BoardView />;
}
