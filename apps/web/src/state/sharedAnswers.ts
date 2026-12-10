import type { FetchedPage } from '@atlas/importer-api';

/**
 * The answers to addresses a page asks for besides its own (an importer's
 * `fetch.addresses` after the first: a MediaWiki wiki's site information,
 * `meta=siteinfo`), kept by session: the next page of the session that asks
 * for the same address takes the answer kept, and the site is not asked
 * again. Only a whole answer of status 200, of at most
 * {@link MAX_SHARED_ANSWER_CHARS} characters, at most
 * {@link MAX_SHARED_ANSWERS} a session; a session over is forgotten. Nothing
 * here asks a site for anything.
 */
export const MAX_SHARED_ANSWERS = 32;
export const MAX_SHARED_ANSWER_CHARS = 256 * 1024;

export class SharedAnswers {
  private readonly bySession = new Map<number, Map<string, FetchedPage>>();

  constructor(private readonly live: (session: number) => boolean) {}

  get(session: number, address: string): FetchedPage | undefined {
    return this.bySession.get(session)?.get(address);
  }

  keep(session: number, address: string, page: FetchedPage & { cut?: boolean }): void {
    if (!this.live(session) || page.status !== 200 || page.cut === true) return;
    if (page.text.length > MAX_SHARED_ANSWER_CHARS) return;
    for (const other of this.bySession.keys()) {
      if (!this.live(other)) this.bySession.delete(other);
    }
    const kept = this.bySession.get(session) ?? new Map<string, FetchedPage>();
    if (kept.size >= MAX_SHARED_ANSWERS && !kept.has(address)) return;
    kept.set(address, page);
    this.bySession.set(session, kept);
  }

  forget(session: number): void {
    this.bySession.delete(session);
  }

  /** How many sessions have answers kept (for tests). */
  get sessions(): number {
    return this.bySession.size;
  }
}
