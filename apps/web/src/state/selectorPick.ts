/**
 * "Choose on the page": the person presses a part of a saved page (shown
 * in a closed frame, see `library/PagePicker.tsx`) and the app writes a
 * selector for it that is likely to last on the site's other pages:
 *
 * 1. the element's own id, when it looks like one a person named;
 * 2. its class names that look named by a person (never one a tool made
 *    up, such as a CSS module's `title__x7Kq2` or `css-1q2w3e`, nor one
 *    that only says a state, such as `active`), with its tag when that
 *    tells it apart;
 * 3. the same of a part around it, with the element under it;
 * 4. and only last, positions (`:nth-of-type`) from the nearest part with
 *    a lasting name, or from the page's body.
 *
 * The first of these that finds the element finds it alone where one can;
 * the person sees how many saved pages it matches, what it would read,
 * and can widen it to the part around or narrow it to a part inside.
 * The words here are pure; the parts that need a page take a `Document`.
 */

/** An element as the selector is made from it: its tag, id, classes and place among its kind. */
export interface PickNode {
  tag: string;
  id: string | null;
  classes: readonly string[];
  /** Its place among the children of its parent with the same tag, from 1. */
  nth: number;
  /** Children of its parent with the same tag. */
  ofType: number;
  parent: PickNode | null;
}

/** Class names that only say a state, which changes as the page is used. */
const STATE_NAMES = new Set([
  'active',
  'selected',
  'open',
  'opened',
  'closed',
  'hover',
  'focus',
  'focused',
  'current',
  'visible',
  'hidden',
  'show',
  'shown',
  'collapsed',
  'expanded',
  'loaded',
  'loading',
  'disabled',
  'checked',
  'clearfix',
]);

/**
 * Whether a class name or id looks made up by a tool rather than named by
 * a person: a CSS module's hash (`title__x7Kq2`, `_3fZx8`), a styling
 * library's (`css-1q2w3e`, `sc-bdfBwQ`, `jsx-2836`), a framework's
 * numbered id (`ember123`, `:r1:`, `react-select-3`), or a part of letters
 * and many digits mixed (`a8f3k2`).
 */
export function isGeneratedName(name: string): boolean {
  if (name.length === 0 || name.length > 60) return true;
  if (/^(?:css|sc|jsx|emotion|styled|svelte|astro|ng|v|data-v)-/iu.test(name)) return true;
  if (/__[A-Za-z0-9-]{4,}$/u.test(name) && /\d|[a-z][A-Z]/u.test(name.split('__').at(-1)!)) {
    return true;
  }
  if (/^_[A-Za-z0-9]{4,}$/u.test(name)) return true;
  if (/[:]/u.test(name)) return true;
  if (/^(?:ember|react|yui|ext-gen|ui-id|mui|radix|headlessui)[-_]?\d/iu.test(name)) return true;
  if (/\d{3,}/u.test(name)) return true;
  return name.split(/[-_]/u).some((piece) => {
    const digits = piece.match(/\d/gu)?.length ?? 0;
    if (piece.length >= 4 && digits >= 2 && /[a-z]/iu.test(piece)) return true;
    // Mixed case twice in a short piece: bdfBwQ, xYzAb.
    const humps = piece.match(/[a-z][A-Z]/gu)?.length ?? 0;
    return piece.length <= 8 && humps >= 2;
  });
}

/** The class names of an element that look named by a person and say no state. */
export const lastingClasses = (classes: readonly string[]): string[] =>
  classes.filter((name) => !isGeneratedName(name) && !STATE_NAMES.has(name.toLowerCase()));

/** The id of an element, when it looks named by a person; null otherwise. */
export const lastingId = (id: string | null): string | null =>
  id && !isGeneratedName(id) ? id : null;

/** A name written so a selector reads it as one name (as `CSS.escape` does, for what pages use). */
export function cssName(name: string): string {
  const rest = name.replace(/[^A-Za-z0-9_\u00a0-\uffff-]/gu, (c) => `\\${c}`);
  return /^\d/u.test(rest) ? `\\3${rest[0]} ${rest.slice(1)}` : rest;
}

/** The ways an element can be named alone, best first, without the parts around it. */
function ownNames(node: PickNode): string[] {
  const names: string[] = [];
  const id = lastingId(node.id);
  if (id) names.push(`#${cssName(id)}`);
  const classes = lastingClasses(node.classes);
  for (const name of classes) names.push(`.${cssName(name)}`);
  for (const name of classes) names.push(`${node.tag}.${cssName(name)}`);
  if (classes.length >= 2) {
    names.push(`.${cssName(classes[0]!)}.${cssName(classes[1]!)}`);
  }
  // A tag that is one of a page's landmarks names it well on its own.
  if (['main', 'article', 'nav', 'aside', 'header', 'footer', 'h1'].includes(node.tag)) {
    names.push(node.tag);
  }
  return names;
}

/** The element as a step of a path: its best lasting name, or its tag and place. */
function stepOf(node: PickNode): string {
  const name = ownNames(node)[0];
  if (name) return name;
  return node.ofType > 1 ? `${node.tag}:nth-of-type(${node.nth})` : node.tag;
}

/**
 * The selectors that may name the element, best first: its own names
 * (id, then lasting classes), then each under the nearest parts around it
 * with a lasting name, then a path of positions from the nearest named
 * part (or the body).
 */
export function selectorCandidates(node: PickNode): string[] {
  const out: string[] = [...ownNames(node)];
  const own = ownNames(node);
  // Under a named part around it: `#content .body`, `.article p`.
  let up = node.parent;
  let depth = 0;
  while (up && up.tag !== 'body' && up.tag !== 'html' && depth < 6) {
    for (const anchor of ownNames(up).slice(0, 2)) {
      // An element with no name of its own is named by its place under the part.
      if (own.length > 0) for (const name of own.slice(0, 2)) out.push(`${anchor} ${name}`);
      out.push(`${anchor} > ${stepOf(node)}`);
    }
    up = up.parent;
    depth++;
  }
  // Positions last, from the nearest named part, or from the body.
  const steps: string[] = [];
  let at: PickNode | null = node;
  while (at && at.tag !== 'body' && at.tag !== 'html') {
    const named = at !== node ? ownNames(at)[0] : undefined;
    if (named) {
      steps.unshift(named);
      break;
    }
    steps.unshift(at.ofType > 1 ? `${at.tag}:nth-of-type(${at.nth})` : at.tag);
    at = at.parent;
  }
  if (!at || at.tag === 'body' || at.tag === 'html') steps.unshift('body');
  out.push(steps.join(' > '));
  return [...new Set(out)];
}

// ---------------------------------------------------------------------------
// On a page

/** An element as a {@link PickNode}, with the parts around it up to the body. */
export function pickNodeOf(element: Element): PickNode {
  const parentElement = element.parentElement;
  const siblings = parentElement
    ? Array.from(parentElement.children).filter((el) => el.localName === element.localName)
    : [element];
  return {
    tag: element.localName,
    id: element.getAttribute('id'),
    classes: Array.from(element.classList),
    nth: siblings.indexOf(element) + 1,
    ofType: siblings.length,
    parent: parentElement ? pickNodeOf(parentElement) : null,
  };
}

/** The elements of `doc` a selector finds; none for a text that is not a selector. */
export function matchesOf(doc: ParentNode, selector: string): Element[] {
  try {
    return Array.from(doc.querySelectorAll(selector));
  } catch {
    return [];
  }
}

/**
 * The selector for `element` of `doc`: the first candidate that finds it
 * alone, else the one that finds it with the fewest others.
 */
export function selectorFor(element: Element, doc: ParentNode): string {
  let best: { selector: string; count: number } | null = null;
  for (const selector of selectorCandidates(pickNodeOf(element))) {
    const found = matchesOf(doc, selector);
    if (!found.includes(element)) continue;
    if (found.length === 1) return selector;
    if (!best || found.length < best.count) best = { selector, count: found.length };
  }
  return best?.selector ?? element.localName;
}

/** What a part of a page would read: its first words, and its headings, pictures and links. */
export interface PickPreview {
  words: string;
  headings: number;
  pictures: number;
  links: number;
}

export function previewOf(element: Element): PickPreview {
  const words = element.textContent.replace(/\s+/gu, ' ').trim();
  return {
    words: words.length > 160 ? `${words.slice(0, 159).trimEnd()}…` : words,
    headings: element.querySelectorAll('h1, h2, h3, h4, h5, h6').length,
    pictures: element.querySelectorAll('img, picture, svg').length,
    links: element.querySelectorAll('a[href]').length,
  };
}

/** A part of a page in words: its first words, and what it holds. */
export function previewInWords(preview: PickPreview): string {
  const holds = [
    `${preview.headings.toLocaleString('en')} heading${preview.headings === 1 ? '' : 's'}`,
    `${preview.pictures.toLocaleString('en')} picture${preview.pictures === 1 ? '' : 's'}`,
    `${preview.links.toLocaleString('en')} link${preview.links === 1 ? '' : 's'}`,
  ].join(', ');
  return preview.words ? `“${preview.words}” (${holds})` : `No words (${holds})`;
}

// ---------------------------------------------------------------------------
// The fields a part of a page can be chosen for

/** A field of a file, or an answer of "Set up this site", a part of the page can be chosen for. */
export interface PickField {
  /** Its id: the field's path in the file (`parts[0].article.content`), or the answer's name. */
  id: string;
  /** What to press, in words, such as "The article text". */
  label: string;
  /** A field that holds a list: the selector is added to it. */
  list: boolean;
  /** Its path in the file, for a field of a file. */
  path?: readonly (string | number)[];
}

/** The fields of a part read by `rules` that a part of a page can be chosen for. */
export function pickFieldsOfPart(index: number): PickField[] {
  const base = ['parts', index] as const;
  const field = (path: readonly (string | number)[], label: string, list = false): PickField => ({
    id: `parts[${index}].${path.join('.')}`,
    label,
    list,
    path: [...base, ...path],
  });
  return [
    field(['article', 'content'], 'The article text'),
    field(['article', 'title'], 'The title'),
    field(['contents', 'links'], 'The menu (its links are the pages)'),
    field(['article', 'remove'], 'A part to leave out of the text', true),
    field(['pictures', 'skip'], 'A picture area to leave out', true),
    field(['article', 'facts'], 'The facts box'),
    field(['article', 'credit'], 'Who wrote it, and when'),
  ];
}
