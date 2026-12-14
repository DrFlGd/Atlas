import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { collectErrors, openAdd, openSiteRules } from './helpers';
import { expect, test } from './layout';
import { DOWNLOADS_BUILD, mock, pickSavedPage, pickSiteFile, realErrors, setUp } from './fakeShell';

/**
 * Site rules, Atlas 1.0: a file of the person's that holds only their
 * changes to a shipped file, saved pages kept as lasting checks of a file,
 * and choosing a selector by pressing a part of a saved page. Against the
 * stand-in shell of `fakeShell.ts` and the made-up "Other wikis" importer,
 * which comes with a file for the made-up Harbour Wiki and tries files read
 * by rules on saved pages. Every site and page here is made up. Only Atlas
 * Importer has the Sites folder, so these tests run in the build with
 * downloads.
 */

test.skip(!DOWNLOADS_BUILD, 'Only a build with downloads keeps site rules files.');
test.use({ layout: 'standard', deviceScaleFactor: 2 });

/** Where the screenshots go: ATLAS_RULES_SHOTS, or beside the other test results. */
const SHOTS = process.env.ATLAS_RULES_SHOTS ?? 'test-results/rules-checks';

const OTHERS = {
  'wiki.example.net': {
    headings: [{ title: 'Basics', pages: ['Welcome'] }],
    pages: { Welcome: { title: 'Welcome', body: 'Hello.' } },
  },
};

/** A screenshot of `what` in the dark theme and in the light one. */
async function shots(page: Page, what: Locator | Page, name: string): Promise<void> {
  await mkdir(SHOTS, { recursive: true });
  for (const theme of ['dark', 'light'] as const) {
    await page.evaluate((theme) => {
      document.documentElement.setAttribute('data-theme', theme);
    }, theme);
    await what.screenshot({ path: join(SHOTS, `${name}-${theme}.png`) });
  }
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-theme', 'dark');
  });
}

const row = (page: Page, key: string) =>
  page.locator(`[data-testid="site-row"][data-key="${key}"]`);

/** A file of changes to the shipped Harbour Wiki file, made on an older version of the importer. */
const HARBOUR_CHANGES = {
  format: 'atlas-site-rules',
  version: 1,
  minor: 3,
  buildsOn: 'site:harbour-wiki',
  madeOn: { version: '0.9.0', mark: '0000000000000000' },
  changes: {
    site: { name: 'Harbour Wiki, slower', notice: null },
    parts: { '0': { reading: { pause: 9 } } },
  },
};

/** A made-up guide read by rules, and a page saved from it. */
const COVE = {
  format: 'atlas-site-rules',
  version: 1,
  site: {
    id: 'cove-guide',
    name: 'Cove Guide',
    game: 'Cove',
    hosts: ['guide.example.org'],
    licence: { blank: true },
  },
  parts: [
    {
      type: 'guide',
      reader: 'rules',
      start: '/cove',
      reading: { ways: ['browse'] },
      pages: { include: ['/cove/*'] },
      contents: { from: 'menu', links: 'nav.menu li a' },
      article: { content: 'main .text', title: 'main h1' },
      order: { from: 'menu' },
    },
  ],
};

const COVE_PAGE = `<!doctype html>
<html><head><title>The Old Quay | Cove Guide</title>
<link rel="canonical" href="https://guide.example.org/cove/old-quay">
<style>body { font-family: sans-serif; margin: 16px; } .menu { background: #eef; padding: 4px; } .text { border: 1px solid #ccc; padding: 8px; }</style>
<script>window.ran = true;</script></head>
<body>
<nav class="menu"><ul>
<li><a href="/cove/harbour">The Harbour</a></li>
<li><a href="/cove/old-quay">The Old Quay</a></li>
</ul></nav>
<main>
<h1>The Old Quay</h1>
<div class="text css-1q2w3e">
<h2>Getting there</h2>
<p>Walk past the nets and the lamp posts until the stones turn green.</p>
<img src="https://guide.example.org/img/quay.png" alt="The quay" width="120" height="60">
<h2>What to find</h2>
<p>Three crates, a rope and a bell.</p>
</div>
</main>
</body></html>`;

/**
 * Errors on the page. The test's own scripts (the fake shell's, the
 * clock's) go into every frame, and the closed frame refuses them.
 */
const pageErrors = (errors: string[]) =>
  realErrors(errors).filter((e) => !e.includes("Blocked script execution in 'about:srcdoc'"));

/** Every request the page makes outside the app itself. */
function requestsOut(page: Page): string[] {
  const out: string[] = [];
  page.on('request', (request) => {
    const url = request.url();
    if (/^https?:\/\/(?:127\.0\.0\.1|localhost)[:/]/u.test(url) || url.startsWith('data:')) return;
    if (url.startsWith('blob:') || url.startsWith('about:')) return;
    out.push(url);
  });
  return out;
}

test('a file of changes lays them over the current shipped file, and says when it changed', async ({
  page,
}) => {
  const errors = collectErrors(page);
  // A file of changes whose shipped file no importer comes with: kept, never read.
  await setUp(page, true, {
    others: OTHERS,
    siteFiles: {
      'lost-wiki.atlas-site.json': JSON.stringify({
        ...HARBOUR_CHANGES,
        buildsOn: 'site:lost-wiki',
        madeOn: undefined,
      }),
    },
  });
  const sites = await openSiteRules(page);
  const lost = row(page, 'own/lost-wiki.atlas-site.json');
  await expect(lost.getByTestId('site-builds-on-missing')).toHaveText(
    'It builds on the shipped file lost-wiki.atlas-site.json, and no importer of this app comes with it now. It holds only your changes, so the site is not read with it. Remove it, or put a full file for the site in its place.',
  );
  await expect(lost.getByTestId('site-switch')).toBeDisabled();
  await expect(lost.getByTestId('site-edit')).toHaveCount(0);

  // Added like any file: checked as the changes laid over the shipped file make it.
  await pickSiteFile(page, { name: 'slower.json', text: JSON.stringify(HARBOUR_CHANGES) });
  await sites.getByTestId('sites-add').click();
  const confirm = sites.getByTestId('sites-confirm');
  await expect(confirm).toContainText('Added harbour-wiki.atlas-site.json');
  await confirm.getByTestId('sites-confirm-on').click();
  const own = row(page, 'own/harbour-wiki.atlas-site.json');
  await expect(own).toHaveAttribute('data-on', 'true');
  await expect(own).toContainText('Harbour Wiki, slower');
  const note = own.getByTestId('site-builds-on');
  await expect(note).toContainText(
    'Builds on the shipped file harbour-wiki.atlas-site.json (version 1.0.0 of Other wikis): it holds only your 3 changes, laid over the shipped file each time the site is read.',
  );
  await expect(note.getByTestId('site-builds-on-changed')).toContainText(
    'The shipped file changed since you made your changes (you made them on version 0.9.0). Your changes are laid over the new one.',
  );
  await note.locator('summary').click();
  await expect(note.locator('li')).toHaveText([
    'site.name',
    'site.notice (taken out)',
    'Part 1, reading.pause',
  ]);
  await expect(row(page, 'other-wikis/harbour-wiki.atlas-site.json')).toContainText(
    'Your file is used',
  );
  await shots(page, own, 'changes-row-shipped-changed');

  // "I have looked at it": the file notes the shipped file it is laid over now, and stays on.
  await note.getByTestId('site-builds-on-seen').click();
  await expect(note.getByTestId('site-builds-on-changed')).toHaveCount(0);
  await expect(own).toHaveAttribute('data-on', 'true');
  const kept = JSON.parse((await mock(page)).sites.files['harbour-wiki.atlas-site.json']!) as {
    madeOn: { version: string };
    changes: unknown;
  };
  expect(kept.madeOn.version).toBe('1.0.0');
  expect(kept.changes).toEqual(HARBOUR_CHANGES.changes);
  await shots(page, own, 'changes-row');

  // "Edit…" opens the whole file the changes make, and saves only what differs.
  await own.getByTestId('site-edit').click();
  const editor = page.getByTestId('rules-editor');
  const text = editor.getByTestId('rules-editor-text');
  await expect(text).toHaveValue(/"name": "Harbour Wiki, slower"/);
  await expect(text).toHaveValue(/"pause": 9/);
  await expect(text).not.toHaveValue(/"notice"/);
  await expect(editor.getByTestId('rules-editor-keep-changes')).toBeChecked();
  await text.fill((await text.inputValue()).replace('"pause": 9', '"pause": 12'));
  await expect(editor.getByTestId('rules-editor-changes').locator('summary')).toHaveText(
    'What is saved: 3 changes',
  );
  await shots(page, editor.getByTestId('rules-editor-keep'), 'changes-editor-keep');
  await editor.getByTestId('rules-editor-save').click();
  await editor.getByTestId('sites-confirm-off').click();
  await editor.getByTestId('rules-editor-done').click();
  const saved = JSON.parse((await mock(page)).sites.files['harbour-wiki.atlas-site.json']!) as {
    changes: unknown;
  };
  expect(saved.changes).toEqual({
    site: { name: 'Harbour Wiki, slower', notice: null },
    parts: { '0': { reading: { pause: 12 } } },
  });
  expect(realErrors(errors)).toEqual([]);
});

test('keeps a saved page as a check, and says when the file reads it differently', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await setUp(page, true, { others: OTHERS });
  const out = requestsOut(page);
  const sites = await openSiteRules(page);
  await pickSiteFile(page, { name: 'cove.json', text: JSON.stringify(COVE) });
  await sites.getByTestId('sites-add').click();
  await sites.getByTestId('sites-confirm-on').click();
  const cove = row(page, 'own/cove-guide.atlas-site.json');

  // Tried on a saved page, then kept as a check beside the file.
  await pickSavedPage(page, { name: 'old-quay.html', text: COVE_PAGE });
  await cove.getByTestId('site-try').click();
  const trial = cove.getByTestId('site-trial');
  await expect(trial.getByTestId('site-trial-facts')).toContainText('Its title is “The Old Quay”.');
  await trial.getByTestId('site-trial-keep').click();
  await expect(trial.getByTestId('site-trial-kept')).toBeVisible();
  await shots(page, trial, 'checks-trial-kept');
  const checks = cove.getByTestId('site-checks');
  await expect(checks.getByTestId('site-checks-summary')).toHaveText(
    'Checks: Its check reads the same.',
  );
  const stored = (await mock(page)).sites.checks!['cove-guide.atlas-site.json']!;
  expect(Object.keys(stored.pages)).toEqual(['check-1.html']);
  expect(stored.pages['check-1.html']).toBe(COVE_PAGE);
  expect(JSON.parse(stored.index)).toMatchObject({
    format: 'atlas-site-checks',
    version: 1,
    checks: [{ id: 1, name: 'old-quay.html', expected: { read: true, title: 'The Old Quay' } }],
  });
  await trial.getByTestId('site-trial-close').click();

  // The file changes: the check is tried again, offline, and reads differently.
  await cove.getByTestId('site-edit').click();
  const editor = page.getByTestId('rules-editor');
  const text = editor.getByTestId('rules-editor-text');
  await text.fill((await text.inputValue()).replace('"main h1"', '"main h3"'));
  await editor.getByTestId('rules-editor-save').click();
  await editor.getByTestId('sites-confirm-on').click();
  await editor.getByTestId('rules-editor-done').click();
  await expect(checks.getByTestId('site-checks-summary')).toHaveText(
    'Checks: 1 of 1 check reads differently.',
  );
  await checks.getByTestId('site-checks-details').click();
  const check = checks.getByTestId('site-check');
  await expect(check).toContainText('old-quay.html · Reads differently');
  await expect(check.getByTestId('site-check-differences').locator('tbody tr').first()).toHaveText(
    'Title“The Old Quay”“The Old Quay | Cove Guide”',
  );
  await shots(page, cove, 'checks-differ');

  // "Accept the new result": what it reads now is what it expects from now on.
  await check.getByTestId('site-check-accept').click();
  await expect(checks.getByTestId('site-checks-summary')).toHaveText(
    'Checks: Its check reads the same.',
  );
  await checks.getByTestId('site-checks-try').click();
  await expect(checks.getByTestId('site-checks-summary')).toHaveText(
    'Checks: Its check reads the same.',
  );
  await shots(page, checks, 'checks-same');
  await checks.getByTestId('site-check-remove').click();
  await expect(checks).toHaveCount(0);
  expect((await mock(page)).sites.checks?.['cove-guide.atlas-site.json']).toBeUndefined();
  expect(out).toEqual([]);
  expect(realErrors(errors)).toEqual([]);
});

test('chooses a selector by pressing a part of the saved page, offline', async ({ page }) => {
  const errors = collectErrors(page);
  await setUp(page, true, { others: OTHERS });
  const out = requestsOut(page);
  const sites = await openSiteRules(page);
  await pickSiteFile(page, { name: 'cove.json', text: JSON.stringify(COVE) });
  await sites.getByTestId('sites-add').click();
  await sites.getByTestId('sites-confirm-off').click();
  const cove = row(page, 'own/cove-guide.atlas-site.json');
  await pickSavedPage(page, { name: 'old-quay.html', text: COVE_PAGE });
  await cove.getByTestId('site-try').click();
  await cove.getByTestId('site-trial').getByTestId('site-trial-choose').click();

  // The editor, on the page: nothing of it runs, and nothing is fetched.
  const editor = page.getByTestId('rules-editor');
  const picker = editor.getByTestId('rules-editor-pick');
  await expect(picker).toBeVisible();
  const frame = picker.getByTestId('rules-editor-pick-frame');
  await expect(frame).toHaveAttribute('data-state', 'shown');
  await expect(frame).toHaveAttribute('sandbox', 'allow-same-origin');
  const inside = page.frameLocator('[data-testid="rules-editor-pick-frame"]');
  expect(
    await frame.evaluate((el) =>
      (el as HTMLIFrameElement).contentDocument?.querySelector('script'),
    ),
  ).toBeNull();
  await expect(inside.locator('img')).not.toHaveAttribute('src', /.+/u);

  // Hovering outlines a part; pressing chooses it, with a selector of lasting names.
  await picker.getByTestId('rules-editor-pick-field').selectOption('parts[0].article.content');
  const crates = inside.getByText('Three crates, a rope and a bell.');
  await crates.hover();
  await expect(crates).toHaveAttribute('data-atlas-hover', '');
  await crates.click();
  const selector = picker.getByTestId('rules-editor-pick-selector');
  await expect(selector).toHaveValue('.text > p:nth-of-type(2)');
  await expect(picker.getByTestId('rules-editor-pick-reach')).toHaveText(
    'Matches 1 saved page of 1 saved page.',
  );
  // Wider: the part around it, named by its lasting class (not the made-up css-1q2w3e).
  await picker.getByTestId('rules-editor-pick-wider').click();
  await expect(selector).toHaveValue('.text');
  await expect(picker.getByTestId('rules-editor-pick-preview')).toHaveText(
    'On this page it reads: “Getting there Walk past the nets and the lamp posts until the stones turn green. What to find Three crates, a rope and a bell.” (2 headings, 1 picture, 0 links)',
  );
  await picker.getByTestId('rules-editor-pick-narrower').click();
  await expect(selector).toHaveValue('.text > p:nth-of-type(2)');
  await picker.getByTestId('rules-editor-pick-wider').click();
  await shots(page, editor, 'choose-on-page');
  await picker.getByTestId('rules-editor-pick-use').click();
  await expect(picker.getByTestId('rules-editor-pick-used')).toHaveText(
    'Put in “The article text”.',
  );
  // A part to leave out is added to its list.
  await picker.getByTestId('rules-editor-pick-field').selectOption('parts[0].article.remove');
  await inside.getByRole('heading', { name: 'What to find' }).click();
  await picker.getByTestId('rules-editor-pick-use').click();
  await editor.getByTestId('rules-editor-view-json').click();
  const text = editor.getByTestId('rules-editor-text');
  await expect(text).toHaveValue(/"content":\s*"\.text"/u);
  await expect(text).toHaveValue(/"remove":\s*\[\s*"\.text > h2:nth-of-type\(2\)"\s*\]/u);
  expect(await page.evaluate(() => (window as { ran?: boolean }).ran)).toBeUndefined();
  expect(out).toEqual([]);
  expect(pageErrors(errors)).toEqual([]);
});

test('“Set up this site” chooses where the text is on the page the window showed', async ({
  page,
}) => {
  const errors = collectErrors(page);
  const address = 'https://tides.example.com/guide/start';
  await setUp(page, true, { others: OTHERS, pages: { [address]: COVE_PAGE } });
  await openAdd(page);
  await page.getByTestId('add-map-url').fill(address);
  await page.getByTestId('add-site-line').getByTestId('add-site-set-up').click();
  const setup = page.getByTestId('site-setup');
  await setup.getByTestId('site-setup-look').click();
  await expect(setup.getByTestId('site-setup-page')).toHaveAttribute('data-look', 'read');
  await setup.getByTestId('site-setup-go-text').click();
  await setup.getByTestId('site-setup-choose').click();
  const picker = setup.getByTestId('site-setup-picker');
  const inside = page.frameLocator('[data-testid="site-setup-picker-frame"]');
  await inside.getByText('Three crates, a rope and a bell.').click();
  await picker.getByTestId('site-setup-picker-wider').click();
  await expect(picker.getByTestId('site-setup-picker-selector')).toHaveValue('.text');
  await picker.getByTestId('site-setup-picker-use').click();
  await expect(setup.getByTestId('site-setup-content')).toHaveValue('.text');
  await picker.getByTestId('site-setup-picker-field').selectOption('menu');
  await inside.locator('nav').click({ position: { x: 2, y: 2 } });
  await expect(picker.getByTestId('site-setup-picker-selector')).toHaveValue('.menu');
  await picker.getByTestId('site-setup-picker-use').click();
  await shots(page, setup, 'setup-choose-on-page');
  expect(pageErrors(errors)).toEqual([]);
});
