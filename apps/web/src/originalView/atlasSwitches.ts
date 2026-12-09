/**
 * Tabs and folding sections of an original page (see `OriginalPage.tsx`),
 * switched by the app's own code: a saved page keeps them as the site's
 * scripts left them, and the frame runs no script. The app knows the
 * common types by their class names, as wikis write them:
 *
 * - Fandom's tabs (`.wds-tabber`, its `.wds-tabs__tab` and
 *   `.wds-tab__content`), shown by `wds-is-current`;
 * - TabberNeue (`.tabber`, its `.tabber__tab` and `.tabber__panel`);
 * - the older Tabber (`.tabber` holding `.tabbertab` blocks, each named by
 *   its `title`), whose row of tabs the app writes where the site's
 *   script had not;
 * - MediaWiki's folding sections (`.mw-collapsible`, folded with
 *   `.mw-collapsed`), with the app's own button where the site's script
 *   had not written one, and its custom toggles (`.mw-customtoggle-…` for
 *   `#mw-customcollapsible-…`).
 *
 * - tabs and folding parts marked the way the web marks them for any
 *   reader (WAI-ARIA): a tab (`role="tab"`) of a `tablist` names its
 *   panel by `aria-controls` and says it is shown by `aria-selected`; any
 *   other element with `aria-expanded` that names parts by `aria-controls`
 *   shows or hides them (an accordion's button, or what a page's reader
 *   kept of it).
 *
 * A `<details>` block folds by itself. The app switches only what it set
 * up here: the elements of a page are never run, only shown or hidden
 * (each element's own style, set by the app).
 */

/** The attribute of the elements the app writes for tabs and folding. */
export const ATLAS_SWITCH = 'data-atlas-switch';

/** The most tab sets and folding sections of one page the app sets up. */
const MAX_SWITCHES = 500;

interface Found {
  closest?: (selector: string) => Element | null;
}
const closestOf = (target: EventTarget | null, selector: string): Element | null => {
  const el = target as Found | null;
  return typeof el?.closest === 'function' ? el.closest(selector) : null;
};

/** Shows or hides an element by its own style, as the app sets it. */
function show(el: Element, shown: boolean): void {
  const style = (el as HTMLElement).style as CSSStyleDeclaration | undefined;
  if (!style) return;
  if (shown) {
    style.removeProperty('display');
    el.removeAttribute('hidden');
    if (el.getAttribute('aria-hidden') === 'true') el.setAttribute('aria-hidden', 'false');
    // A part the page's sheets hide but for a class its script set: shown as a block.
    const view = el.ownerDocument.defaultView;
    if (view?.getComputedStyle(el).display === 'none') style.setProperty('display', 'block');
  } else {
    style.setProperty('display', 'none');
  }
}

/** The elements of `root` that `selector` finds and that belong to `root`, not to a set inside it. */
const ownOf = (root: Element, selector: string, set: string): Element[] =>
  Array.from(root.querySelectorAll(selector)).filter(
    (el) => el.parentElement?.closest(set) === root,
  );

// ---------------------------------------------------------------------------
// Tabs

/** Shows the tab at `index` of a Fandom tab set, and only it. */
function wdsShow(tabber: Element, index: number): void {
  const tabs = ownOf(tabber, '.wds-tabs__tab', '.wds-tabber');
  const panels = Array.from(tabber.children).filter((el) =>
    el.classList.contains('wds-tab__content'),
  );
  tabs.forEach((tab, n) => tab.classList.toggle('wds-is-current', n === index));
  panels.forEach((panel, n) => {
    panel.classList.toggle('wds-is-current', n === index);
  });
}

/** The tabs and panels of a TabberNeue set. */
function neueParts(tabber: Element): { tabs: Element[]; panels: Element[] } {
  return {
    tabs: ownOf(tabber, '.tabber__tab', '.tabber'),
    panels: ownOf(tabber, '.tabber__panel', '.tabber'),
  };
}

/** Shows the tab at `index` of a TabberNeue set, and only it. */
function neueShow(tabber: Element, index: number): void {
  const { tabs, panels } = neueParts(tabber);
  tabs.forEach((tab, n) => {
    tab.setAttribute('aria-selected', n === index ? 'true' : 'false');
  });
  panels.forEach((panel, n) => {
    show(panel, n === index);
  });
}

/** The blocks of an older Tabber set, and its row of tabs. */
function oldParts(tabber: Element): { blocks: Element[]; nav: Element | null } {
  return {
    blocks: Array.from(tabber.children).filter((el) => el.classList.contains('tabbertab')),
    nav: Array.from(tabber.children).find((el) => el.classList.contains('tabbernav')) ?? null,
  };
}

/** Shows the block at `index` of an older Tabber set, and only it. */
function oldShow(tabber: Element, index: number): void {
  const { blocks, nav } = oldParts(tabber);
  blocks.forEach((block, n) => {
    block.classList.toggle('tabbertabhide', n !== index);
    show(block, n === index);
  });
  Array.from(nav?.children ?? []).forEach((item, n) => {
    item.classList.toggle('tabberactive', n === index);
  });
}

// ---------------------------------------------------------------------------
// Tabs and folding parts marked as the web marks them (WAI-ARIA)

/** The elements an element names by `aria-controls`, in the page. */
function controlled(doc: Document, el: Element): Element[] {
  return (el.getAttribute('aria-controls') ?? '')
    .split(/\s+/u)
    .filter(Boolean)
    .flatMap((id) => doc.getElementById(id) ?? []);
}

/** The tabs of a tab list, not those of a list inside it. */
const ariaTabs = (list: Element): Element[] =>
  Array.from(list.querySelectorAll('[role="tab"][aria-controls]')).filter(
    (tab) => tab.closest('[role="tablist"]') === list,
  );

/** The class names an attribute of a tab list holds, separated by spaces. */
const classNames = (list: Element, attribute: string): string[] =>
  (list.getAttribute(attribute) ?? '').split(/\s+/u).filter(Boolean).slice(0, 20);

/** Gives an element the classes of one shown (`on`), or of one not shown (`off`). */
function moveClasses(el: Element, shown: boolean, on: string[], off: string[]): void {
  for (const name of on) el.classList.toggle(name, shown);
  for (const name of off) el.classList.toggle(name, !shown);
}

/**
 * Shows the panel of the tab at `index` of a tab list, and only it. Where
 * the page's reader named the classes the site's script moves from tab to
 * tab (`data-tab-on`, `data-tab-off`, `data-panel-on`, `data-panel-off` on
 * the list), they are moved too, so the tab shown looks as the site shows it.
 */
function ariaTabShow(doc: Document, list: Element, index: number): void {
  const tabOn = classNames(list, 'data-tab-on');
  const tabOff = classNames(list, 'data-tab-off');
  const panelOn = classNames(list, 'data-panel-on');
  const panelOff = classNames(list, 'data-panel-off');
  ariaTabs(list).forEach((tab, n) => {
    tab.setAttribute('aria-selected', n === index ? 'true' : 'false');
    moveClasses(tab, n === index, tabOn, tabOff);
    for (const panel of controlled(doc, tab)) {
      moveClasses(panel, n === index, panelOn, panelOff);
      show(panel, n === index);
    }
  });
}

/** Shows or hides what an element with `aria-expanded` names, and says so on it. */
function disclose(doc: Document, control: Element): boolean {
  const parts = controlled(doc, control);
  if (parts.length === 0) return false;
  const open = control.getAttribute('aria-expanded') !== 'true';
  control.setAttribute('aria-expanded', open ? 'true' : 'false');
  for (const part of parts) show(part, open);
  return true;
}

// ---------------------------------------------------------------------------
// Folding sections

/** The parts of a folding section that fold: rows after the first of a table, else its content. */
function foldingParts(section: Element): Element[] {
  if (section.localName === 'table') {
    const rows = Array.from(section.querySelectorAll('tr')).filter(
      (row) => row.closest('table') === section,
    );
    return rows.slice(1);
  }
  const content = Array.from(section.children).filter((el) =>
    el.classList.contains('mw-collapsible-content'),
  );
  if (content.length > 0) return content;
  return Array.from(section.children).filter(
    (el) => !el.classList.contains('mw-collapsible-toggle') && !el.hasAttribute(ATLAS_SWITCH),
  );
}

/** Folds or unfolds a section, and says so on its button. */
function fold(section: Element, folded: boolean): void {
  section.classList.toggle('mw-collapsed', folded);
  for (const part of foldingParts(section)) show(part, !folded);
  const toggle = Array.from(section.querySelectorAll('.mw-collapsible-toggle')).find(
    (el) => el.closest('.mw-collapsible') === section,
  );
  if (!toggle) return;
  toggle.classList.toggle('mw-collapsible-toggle-collapsed', folded);
  toggle.classList.toggle('mw-collapsible-toggle-expanded', !folded);
  toggle.setAttribute('aria-expanded', folded ? 'false' : 'true');
  const words = toggle.querySelector('.mw-collapsible-text');
  if (words) words.textContent = folded ? 'show' : 'hide';
  else if (toggle.hasAttribute(ATLAS_SWITCH)) toggle.textContent = folded ? 'show' : 'hide';
}

/** Whether a folding section is folded now. */
const folded = (section: Element): boolean =>
  section.classList.contains('mw-collapsed') ||
  foldingParts(section).some(
    (part) => ((part as HTMLElement).style as CSSStyleDeclaration | undefined)?.display === 'none',
  );

/** The app's own button of a folding section, where the site's script wrote none. */
function writeToggle(doc: Document, section: Element): void {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'mw-collapsible-toggle';
  button.setAttribute(ATLAS_SWITCH, '');
  button.textContent = 'hide';
  if (section.localName === 'table') {
    const row = section.querySelector('tr');
    const cell = row?.lastElementChild;
    if (cell) cell.append(button);
    else return;
  } else {
    section.prepend(button);
  }
}

// ---------------------------------------------------------------------------

/**
 * Sets up the tabs and folding sections of the page in `doc`: each tab
 * set shows one tab (the one the page marks as current, else its first),
 * an older Tabber set gets a row of tabs where it has none, and each
 * folding section a button where it has none, folded as the page says.
 */
export function prepareSwitches(doc: Document): void {
  let count = 0;
  for (const tabber of Array.from(doc.querySelectorAll('.wds-tabber'))) {
    if (count++ >= MAX_SWITCHES) return;
    const tabs = ownOf(tabber, '.wds-tabs__tab', '.wds-tabber');
    const current = tabs.findIndex((tab) => tab.classList.contains('wds-is-current'));
    wdsShow(tabber, Math.max(current, 0));
  }
  for (const tabber of Array.from(doc.querySelectorAll('.tabber'))) {
    if (count++ >= MAX_SWITCHES) return;
    const { tabs, panels } = neueParts(tabber);
    if (tabs.length > 0 && panels.length > 0) {
      const current = tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true');
      neueShow(tabber, Math.max(current, 0));
      continue;
    }
    const { blocks, nav } = oldParts(tabber);
    if (blocks.length === 0) continue;
    if (!nav) {
      const list = doc.createElement('ul');
      list.className = 'tabbernav';
      list.setAttribute(ATLAS_SWITCH, '');
      for (const block of blocks) {
        const item = doc.createElement('li');
        // A link to nowhere, so it is pressed as the site's own are; the app catches it.
        const button = doc.createElement('a');
        button.setAttribute('href', '#');
        const name = block.getAttribute('title')?.trim() ?? '';
        button.textContent = name === '' ? `Tab ${list.children.length + 1}` : name;
        item.append(button);
        list.append(item);
      }
      tabber.prepend(list);
      tabber.classList.add('tabberlive');
    }
    const current = blocks.findIndex((block) => !block.classList.contains('tabbertabhide'));
    oldShow(tabber, Math.max(current, 0));
  }
  for (const list of Array.from(doc.querySelectorAll('[role="tablist"]'))) {
    if (count++ >= MAX_SWITCHES) return;
    const tabs = ariaTabs(list);
    if (tabs.length === 0) continue;
    const current = tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true');
    ariaTabShow(doc, list, Math.max(current, 0));
  }
  for (const section of Array.from(doc.querySelectorAll('.mw-collapsible'))) {
    if (count++ >= MAX_SWITCHES) return;
    const hasToggle = Array.from(section.querySelectorAll('.mw-collapsible-toggle')).some(
      (el) => el.closest('.mw-collapsible') === section,
    );
    if (!hasToggle) writeToggle(doc, section);
    fold(section, folded(section));
  }
}

/**
 * Switches what a press at `target` asks for: a tab, a folding section's
 * button, a custom toggle, or a part marked as the web marks tabs and folds. Whether it switched anything.
 */
export function switchAt(doc: Document, target: EventTarget | null): boolean {
  const wds = closestOf(target, '.wds-tabs__tab');
  const wdsSet = wds?.closest('.wds-tabber');
  if (wds && wdsSet) {
    wdsShow(wdsSet, ownOf(wdsSet, '.wds-tabs__tab', '.wds-tabber').indexOf(wds));
    return true;
  }
  const neue = closestOf(target, '.tabber__tab');
  const neueSet = neue?.closest('.tabber');
  if (neue && neueSet) {
    neueShow(neueSet, neueParts(neueSet).tabs.indexOf(neue));
    return true;
  }
  const item = closestOf(target, '.tabbernav > li');
  const oldSet = item?.parentElement?.parentElement;
  if (item && oldSet?.classList.contains('tabber')) {
    oldShow(oldSet, Array.from(item.parentElement!.children).indexOf(item));
    return true;
  }
  const toggle = closestOf(target, '.mw-collapsible-toggle');
  const section = toggle?.closest('.mw-collapsible');
  if (toggle && section) {
    fold(section, !folded(section));
    return true;
  }
  const tab = closestOf(target, '[role="tab"][aria-controls]');
  const list = tab?.closest('[role="tablist"]');
  if (tab && list) {
    ariaTabShow(doc, list, ariaTabs(list).indexOf(tab));
    return true;
  }
  const control = closestOf(target, '[aria-expanded][aria-controls]');
  if (control && control.getAttribute('role') !== 'tab' && disclose(doc, control)) return true;
  const custom = closestOf(target, '[class*="mw-customtoggle-"]');
  if (custom) {
    const names = Array.from(custom.classList)
      .filter((name) => name.startsWith('mw-customtoggle-'))
      .map((name) => name.slice('mw-customtoggle-'.length));
    for (const name of names) {
      const aimed = doc.getElementById(`mw-customcollapsible-${name}`);
      if (aimed) fold(aimed, !folded(aimed));
    }
    return names.length > 0;
  }
  return false;
}
