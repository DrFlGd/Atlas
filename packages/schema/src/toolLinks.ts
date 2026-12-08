import { z } from 'zod';

/**
 * Links to the tools of a game's site (the manifest's `toolLinks`): which
 * web links in the text of the game's pages lead to a tool of the site
 * that is no page to read, such as a planner a script draws or a database.
 * A site rules file states them for a wiki or guide part
 * (`article.toolLinks`, see `atlas-site-rules.md` in `@atlas/importer-api`),
 * and an importer writes them into the pack it builds, with their hosts.
 *
 * The text of a page keeps such a link as the web link it is. The app shows
 * it as a button that opens the site, marked so the app can tell it from
 * other web links (see `toolLinkFits` in `@atlas/core`).
 *
 * Each entry has:
 *
 * - `hosts`: the hosts such links are on, lower case, without `www.` (the
 *   same host with `www.` counts too);
 * - `address`: the path of such a link, an address pattern as a site rules
 *   file writes one (`*` for any run of characters without `/`, `**` for
 *   any run with them).
 */

/** Entries a manifest's `toolLinks` holds at most. */
export const MAX_TOOL_LINKS = 10;
/** Hosts one entry names at most. */
export const MAX_TOOL_LINK_HOSTS = 10;
/** The longest address pattern of an entry. */
export const MAX_TOOL_LINK_ADDRESS = 300;

/** A host as an entry names it: lower case, at least two labels, no `www.` before it. */
const HOST =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;

/**
 * Why `text` cannot be the address of an entry of `toolLinks`, or null: a
 * path from `/`, at most {@link MAX_TOOL_LINK_ADDRESS} characters, with no
 * `?`, `#`, space, backslash, `{` or `}`, and no run of three `*`.
 */
export function toolLinkAddressProblem(text: string): string | null {
  if (!text.startsWith('/')) return 'must begin with /';
  if (text.length > MAX_TOOL_LINK_ADDRESS) {
    return `must be at most ${MAX_TOOL_LINK_ADDRESS} characters`;
  }
  if (/[?#\s\\]/u.test(text)) return 'must be a path only, without ?, #, spaces or backslashes';
  if (text.includes('***')) return 'may hold * or **, but not three * in a row';
  if (/[{}]/u.test(text)) return 'may not hold { or }';
  return null;
}

/** The schema of one entry: strict when a pack is written, tolerant when it is read. */
export function toolLinkEntrySchema(reading: boolean) {
  const shape = {
    hosts: z
      .array(
        z
          .string()
          .regex(HOST, 'must be a host name in lower case')
          .refine((host) => !host.startsWith('www.'), 'must be written without www.'),
      )
      .min(1)
      .max(MAX_TOOL_LINK_HOSTS),
    address: z.string().superRefine((text, ctx) => {
      const problem = toolLinkAddressProblem(text);
      if (problem) ctx.addIssue({ code: 'custom', message: problem, input: text });
    }),
  };
  return reading ? z.object(shape) : z.strictObject(shape);
}

/** One entry of a manifest's `toolLinks`. */
export type ToolLink = z.infer<ReturnType<typeof toolLinkEntrySchema>>;

/** The manifest's `toolLinks` as a pack is written: 1 to {@link MAX_TOOL_LINKS} entries. */
export const toolLinksWriteSchema = z.array(toolLinkEntrySchema(false)).min(1).max(MAX_TOOL_LINKS);

/**
 * The manifest's `toolLinks` as a pack is read: an entry that cannot be
 * read is left out, and a value that is no list reads as none.
 */
export const toolLinksReadSchema = z
  .array(z.unknown())
  .transform((list) =>
    list.slice(0, MAX_TOOL_LINKS).flatMap((value) => {
      const link = toolLinkEntrySchema(true).safeParse(value);
      return link.success ? [link.data] : [];
    }),
  )
  .optional()
  .catch(undefined) as unknown as z.ZodOptional<typeof toolLinksWriteSchema>;
