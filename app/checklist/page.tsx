import type { Metadata } from 'next';
import { ChecklistView } from '@/components/ChecklistView';

export const metadata: Metadata = { title: 'Checklist' };

export default function Page() {
  return <ChecklistView />;
}
