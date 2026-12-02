import { homeOfPage } from '../home/HomeApp.js';
import type { HomeData } from '../home/HomeApp.js';
import type { RunningEdge } from '../server/startEdge.js';

/** What the "Your apps" of the person signed in with `cookie` lists, as the page at `/` carries it */
export async function homeOf(magnetic: RunningEdge, cookie: string): Promise<HomeData & { status: number; page: string }> {
    const response = await fetch(`${magnetic.origin}/`, { redirect: 'manual', headers: { Cookie: cookie } });
    const page = await response.text();
    return { status: response.status, page, ...homeOfPage(page) };
}
