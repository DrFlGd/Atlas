/**
 * The layout a game's guide pages are shown in, in Guides:
 *
 * - `wiki`: the site's menu in a bar beside the page (a tree of its
 *   sections), the page's own headings in a box at the top of the page;
 *   the default, as every page was shown before there was a choice;
 * - `guide`: the site's menu in a bar across the top (its sections, each
 *   opening the pages in it), the page's own headings in a card beside
 *   the page, and the text wider. For a site whose own menu is a bar
 *   across the top of its pages, such as a site of written guides.
 *
 * A site rules file says which a site's pages are shown in: `guide` where
 * its menu comes from the bar across the top of its pages (`menu.from` is
 * `top`), else `wiki`. An importer writes it into the pack it builds (the
 * manifest's `pageLayout`), and only `guide`: a pack without it is shown
 * as `wiki`. The person's own choice for the pages of one source, kept on
 * the device, wins over the pack's.
 */

/** The layouts a game's guide pages can be shown in. */
export const PAGE_LAYOUTS = ['wiki', 'guide'] as const;
export type PageLayout = (typeof PAGE_LAYOUTS)[number];

/** The layout pages are shown in when nothing says otherwise. */
export const DEFAULT_PAGE_LAYOUT: PageLayout = 'wiki';

/** Whether `value` names a page layout. */
export function isPageLayout(value: unknown): value is PageLayout {
  return typeof value === 'string' && (PAGE_LAYOUTS as readonly string[]).includes(value);
}

/**
 * The layout pages are shown in: the person's choice, else the pack's
 * (as the site's rules file says), else {@link DEFAULT_PAGE_LAYOUT}.
 */
export function shownPageLayout(
  chosen: PageLayout | null | undefined,
  pack: PageLayout | null | undefined,
): PageLayout {
  return chosen ?? pack ?? DEFAULT_PAGE_LAYOUT;
}
