import type { APIRoute } from 'astro';
import notice from '../../../../NOTICE?raw';

export const GET: APIRoute = () => new Response(notice);
