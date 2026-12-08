import type { APIRoute } from 'astro';
import { buildTimeline } from '../lib/timeline';

export const GET: APIRoute = async () => {
  const timeline = await buildTimeline();
  return new Response(JSON.stringify(timeline), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
};
