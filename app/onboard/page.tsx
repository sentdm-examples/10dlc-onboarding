import type { Metadata } from 'next';
import { Wizard } from '@/components/Wizard';

export const metadata: Metadata = { title: 'Register' };

export default function Page() {
  return <Wizard />;
}
