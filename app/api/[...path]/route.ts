import { route } from '@/src/next-handler';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
// A board read pages through the sender profiles and reads each unfinished market, which can take longer than a send.
export const maxDuration = 60;

const api = route('handle');
export const GET = api;
export const POST = api;
export const PATCH = api;
export const DELETE = api;
