import type { Metadata } from 'next';
import { CampaignEditor } from '@/components/CampaignEditor';

export const metadata: Metadata = { title: 'Campaigns' };

export default function Page() {
  return <CampaignEditor />;
}
