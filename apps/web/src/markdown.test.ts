import { describe, expect, it } from 'vitest';
import {
  guideHeadings,
  guideSearchText,
  isInlinePicture,
  renderGuideMarkdown,
  shownSize,
  withoutBoxes,
} from './markdown';

describe('renderGuideMarkdown', () => {
  it('renders ordinary Markdown', () => {
    const html = renderGuideMarkdown('Herbs grow near **water**.\n\n- one\n- two');
    expect(html).toContain('<strong>water</strong>');
    expect(html).toContain('<li>one</li>');
  });

  it('escapes raw HTML instead of passing it through', () => {
    const html = renderGuideMarkdown(
      '<script>alert(1)</script>\n\n<img src=x onerror="alert(2)">\n\nText <b onclick="x()">bold</b>',
    );
    expect(html).not.toMatch(/<script|<img|<b /);
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&lt;img src=x onerror=');
  });

  it('opens links in a new tab without opener or referrer', () => {
    const html = renderGuideMarkdown('[notes](https://example.test/a) and https://example.test/b');
    expect(html).toContain(
      '<a href="https://example.test/a" target="_blank" rel="noopener noreferrer">notes</a>',
    );
    expect(html).toContain(
      '<a href="https://example.test/b" target="_blank" rel="noopener noreferrer">',
    );
  });

  it('drops script links and does not load images', () => {
    const html = renderGuideMarkdown(
      '[click](javascript:alert(1)) ![a tracking pixel](https://example.test/p.png)',
    );
    expect(html).not.toContain('href="javascript');
    expect(html).not.toContain('<img');
  });
});

describe('fixed-width text', () => {
  it('keeps a fenced block character for character, in a fence longer than any run inside', () => {
    const text = [
      '+----------+-----+',
      '| A  table |  3  |',
      '+----------+-----+',
      '',
      '',
      '    ``` <not a tag> & *not emphasis*',
      '  trailing spaces   ',
    ].join('\n');
    const html = renderGuideMarkdown(
      ['Before.', '', '````', text, '````', '', 'After.'].join('\n'),
    );
    const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    expect(html).toContain(`<pre><code>${escaped}\n</code></pre>`);
    expect(html).toContain('<p>After.</p>');
  });
});

describe('in-app links', () => {
  const known = new Set(['demo:loc:0412', 'demo:guide:walk', 'demo:checklist:waystones']);
  const options = { isAppTarget: (id: string) => known.has(id) };

  it('turns a link to a content id into a button that carries the id', () => {
    const html = renderGuideMarkdown(
      'Go to [the old well](demo:loc:0412), then read [the walkthrough](demo:guide:walk "Part 2").',
      options,
    );
    expect(html).toContain(
      '<button type="button" class="app-link" data-atlas-target="demo:loc:0412">the old well</button>',
    );
    expect(html).toContain(
      '<button type="button" class="app-link" data-atlas-target="demo:guide:walk" title="Part 2">the walkthrough</button>',
    );
    expect(html).not.toContain('href="demo:');
    expect(html).not.toContain('target="_blank"');
  });

  it('keeps formatting inside the link and handles autolinks', () => {
    const html = renderGuideMarkdown(
      '[**every** stone](demo:checklist:waystones) <demo:loc:0412>',
      options,
    );
    expect(html).toContain(
      'data-atlas-target="demo:checklist:waystones"><strong>every</strong> stone</button>',
    );
    expect(html).toContain('data-atlas-target="demo:loc:0412">demo:loc:0412</button>');
  });

  it('shows a link to something the pack does not have as plain text', () => {
    const html = renderGuideMarkdown(
      '[gone](demo:loc:9999), [elsewhere](other:loc:0412) and [a thing](demo:entity:x)',
      options,
    );
    expect(html).toContain('<span class="app-link-missing">gone</span>');
    expect(html).toContain('<span class="app-link-missing">elsewhere</span>');
    expect(html).toContain('<span class="app-link-missing">a thing</span>');
    expect(html).not.toMatch(/<a |<button/);
    // Without a pack to check against, no id link can be followed.
    expect(renderGuideMarkdown('[well](demo:loc:0412)')).toContain('app-link-missing');
  });

  it('on a page read from a site, says that a page it links to was not read yet', () => {
    const page = { ...options, unreadPage: 'This page has not been read yet' };
    const html = renderGuideMarkdown(
      '[the gate](demo:guide:gate), [gone](demo:loc:9999) and [named](demo:guide:x "Its name")',
      page,
    );
    expect(html).toContain(
      '<span class="app-link-missing" data-unread="" title="This page has not been read yet">the gate</span>',
    );
    // Only a link to a page; a title of its own wins.
    expect(html).toContain('<span class="app-link-missing">gone</span>');
    expect(html).toContain('title="Its name">named</span>');
    // Elsewhere a link to a page that is not there stays as it was.
    expect(renderGuideMarkdown('[the gate](demo:guide:gate)', options)).toContain(
      '<span class="app-link-missing">the gate</span>',
    );
  });

  it('leaves web links alone next to in-app links', () => {
    const html = renderGuideMarkdown(
      '[site](https://example.test/) and [well](demo:loc:0412)',
      options,
    );
    expect(html).toContain(
      '<a href="https://example.test/" target="_blank" rel="noopener noreferrer">site</a>',
    );
    expect(html).toContain('data-atlas-target="demo:loc:0412">well</button>');
  });
});

describe('web links that name a location of a map', () => {
  const found: Record<string, { locationId: string; gameId?: string }> = {
    'https://maps.example.org/isle/harbour?spot=17': { locationId: 'demo:loc:0017' },
    'https://maps.example.org/isle/deep?spot=40': {
      locationId: 'isle-two:loc:40',
      gameId: 'isle-two',
    },
  };
  const options = {
    isAppTarget: (id: string) => id === 'demo:loc:0017',
    mapLink: (href: string) => found[href] ?? null,
  };

  it('makes a link whose location was found an in-app link to it, of another game too', () => {
    const html = renderGuideMarkdown(
      '[the rusty key](https://maps.example.org/isle/harbour?spot=17 "On the map") and [the lamp](https://maps.example.org/isle/deep?spot=40)',
      options,
    );
    expect(html).toContain(
      '<button type="button" class="app-link" data-atlas-target="demo:loc:0017" title="On the map">the rusty key</button>',
    );
    expect(html).toContain(
      '<button type="button" class="app-link" data-atlas-target="isle-two:loc:40" data-atlas-game="isle-two">the lamp</button>',
    );
    expect(html).not.toContain('<a ');
  });

  it('leaves a link whose location was not found the web link it was', () => {
    const html = renderGuideMarkdown(
      '[gone](https://maps.example.org/isle/harbour?spot=99) and <https://maps.example.org/isle/harbour?spot=17>',
      options,
    );
    expect(html).toContain(
      '<a href="https://maps.example.org/isle/harbour?spot=99" target="_blank" rel="noopener noreferrer">gone</a>',
    );
    // An address written out in the text is a link as any.
    expect(html).toContain(
      'data-atlas-target="demo:loc:0017">https://maps.example.org/isle/harbour?spot=17</button>',
    );
    // Without the option, every web link stays one.
    expect(renderGuideMarkdown('[key](https://maps.example.org/isle/harbour?spot=17)')).toContain(
      'target="_blank"',
    );
  });
});

describe('hidden text', () => {
  const known = new Set(['demo:loc:0412', 'demo:loc:0413']);
  const options = { isAppTarget: (id: string) => known.has(id) };
  const SHOW = (part: number) =>
    `<button type="button" class="hidden-text-show" data-hidden-show="${part}">Show hidden text</button>`;
  const SPAN = (part: number) => `<span class="hidden-text" data-hidden-part="${part}" hidden="">`;

  it('hides text inside a sentence behind a button', () => {
    const html = renderGuideMarkdown('Pull the ||left|| lever, then the ||right|| one.');
    expect(html).toBe(
      `<p>Pull the ${SHOW(1)}${SPAN(1)}left</span> lever, then the ${SHOW(2)}${SPAN(2)}right</span> one.</p>\n`,
    );
  });

  it('keeps in-app links working inside hidden text', () => {
    const html = renderGuideMarkdown('The key: ||[Well lever](demo:loc:0412)||', options);
    expect(html).toBe(
      `<p>The key: ${SHOW(1)}${SPAN(1)}<button type="button" class="app-link" data-atlas-target="demo:loc:0412">Well lever</button></span></p>\n`,
    );
  });

  it('hides a part that spans paragraphs, a list and code', () => {
    const html = renderGuideMarkdown(
      [
        'Solution: ||Turn the valves in this order:',
        '',
        '1. Left',
        '2. [Right](demo:loc:0413)',
        '',
        '```',
        'code',
        '```',
        '',
        'Then pull the lever.||',
        '',
        'Still shown.',
      ].join('\n'),
      options,
    );
    expect(html).toContain(
      `<p>Solution: ${SHOW(1)}${SPAN(1)}Turn the valves in this order:</span></p>`,
    );
    expect(html).toContain('<ol data-hidden-part="1" hidden="">');
    expect(html).toContain('data-atlas-target="demo:loc:0413">Right</button>');
    expect(html).toContain(
      '<div class="hidden-text-block" data-hidden-part="1" hidden><pre><code>code',
    );
    expect(html).toContain(`<p>${SPAN(1)}Then pull the lever.</span></p>`);
    expect(html).toContain('<p>Still shown.</p>');
    // One button for the whole part.
    expect(html.match(/data-hidden-show/g)).toHaveLength(1);
  });

  it('nests properly with emphasis and links around the bars', () => {
    const html = renderGuideMarkdown('**a ||b** c|| and [go ||there||](demo:loc:0412)', options);
    expect(html).toBe(
      `<p><strong>a ${SHOW(1)}${SPAN(1)}b</span></strong>${SPAN(1)} c</span> and ` +
        `${SHOW(2)}<button type="button" class="app-link" data-atlas-target="demo:loc:0412">go ${SPAN(2)}there</span></button></p>\n`,
    );
  });

  it('hides list items between bars in a tight list', () => {
    const html = renderGuideMarkdown('- a ||b\n- c\n- d|| e');
    expect(html).toBe(
      `<ul>\n<li>a ${SHOW(1)}${SPAN(1)}b</span></li>\n<li data-hidden-part="1" hidden="">${SPAN(1)}c</span></li>\n<li>${SPAN(1)}d</span> e</li>\n</ul>\n`,
    );
  });

  it('leaves a bar without a partner, bars in code and escaped bars as text', () => {
    expect(renderGuideMarkdown('a || b')).toBe('<p>a || b</p>\n');
    expect(renderGuideMarkdown('||a|| ||')).toBe(`<p>${SHOW(1)}${SPAN(1)}a</span> ||</p>\n`);
    expect(renderGuideMarkdown('`x || y` ||')).toBe('<p><code>x || y</code> ||</p>\n');
    expect(renderGuideMarkdown('\\|\\|a\\|\\|')).toBe('<p>||a||</p>\n');
  });

  it('stays safe: no raw HTML or images get in through hidden text', () => {
    const html = renderGuideMarkdown(
      '||<img src=x onerror="alert(1)"> ![p](https://example.test/p.png) [x](javascript:alert(1))||',
    );
    expect(html).not.toMatch(/<img|href="javascript|onerror="/);
    expect(html).toContain('&lt;img');
  });
});

describe('raised and lowered text, and line breaks in table cells', () => {
  it('raises ^text^ and lowers ~text~, and leaves strikethrough as it is', () => {
    expect(renderGuideMarkdown('The Vale^DLC^ and H~2~O, ~~struck~~.')).toBe(
      '<p>The Vale<sup>DLC</sup> and H<sub>2</sub>O, <s>struck</s>.</p>\n',
    );
    // A note's mark, as a page shows it.
    expect(renderGuideMarkdown('As told^\\[a\\]^ before.')).toBe(
      '<p>As told<sup>[a]</sup> before.</p>\n',
    );
  });

  it('holds a space only escaped, and marks, links and code inside', () => {
    expect(renderGuideMarkdown('^two\\ words^')).toBe('<p><sup>two words</sup></p>\n');
    expect(renderGuideMarkdown('^**b**^ ~`a b`~ ^[c d](demo:guide:walk)^')).toBe(
      '<p><sup><strong>b</strong></sup> <sub><code>a b</code></sub> <sup><span class="app-link-missing">c d</span></sup></p>\n',
    );
  });

  it('does not make marks of text that only looks like them', () => {
    for (const text of [
      'x^2 + y^2 = r^2',
      '^two words^',
      'a ^ b ^ c',
      '\\^not raised\\^ and \\~not lowered\\~',
      '~ about 5 ~',
      '^^',
      '`^code^`',
      'a^\nb^',
    ]) {
      expect(renderGuideMarkdown(text)).not.toMatch(/<su[pb]>/);
    }
  });

  it('stays safe: nothing but the tags the renderer makes', () => {
    const html = renderGuideMarkdown(
      '^<img src=x onerror="alert(1)">^ ~[x](javascript:alert(1))~ ^![p](https://example.test/p.png)^',
    );
    expect(html).not.toMatch(/<img|href="javascript|onerror="/);
  });

  it('hides text in a table cell, its bars escaped as a table needs any bar there', () => {
    const html = renderGuideMarkdown('| Room | Floor |\n| --- | --- |\n| \\|\\|Vault\\|\\| | 9 |');
    expect(html).toContain(
      '<td><button type="button" class="hidden-text-show" data-hidden-show="1">Show hidden text</button><span class="hidden-text" data-hidden-part="1" hidden="">Vault</span></td>\n<td>9</td>',
    );
  });

  it('breaks a line in a table cell at <br>, and nowhere else', () => {
    const html = renderGuideMarkdown(
      '| Damage | Note |\n| --- | --- |\n| 82 DPS<br>16.4 a hit | a<BR>b \\<br> c `x<br>y` |\n\nA <br> in text.',
    );
    expect(html).toContain('<td>82 DPS<br>\n16.4 a hit</td>');
    // Only the exact text, not escaped, not in code.
    expect(html).toContain('<td>a&lt;BR&gt;b &lt;br&gt; c <code>x&lt;br&gt;y</code></td>');
    expect(html).toContain('<p>A &lt;br&gt; in text.</p>');
    expect(guideSearchText('| a |\n| - |\n| one<br>two |')).toBe('a one two');
  });

  it('hides a whole table between bars in paragraphs of their own, and leaves out the last bar', () => {
    const html = renderGuideMarkdown('||\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n||\n\nAfter.');
    expect(html).toMatch(
      /^<p><button type="button" class="hidden-text-show" data-hidden-show="1">Show hidden text<\/button><\/p>\n<table data-hidden-part="1" hidden="">/,
    );
    expect(html).toMatch(/<\/table>\n+<p>After\.<\/p>\n$/);
    expect(guideSearchText('||\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n||\n\nAfter.')).toBe('After.');
  });
});

describe('coloured words', () => {
  it('colours [words]{color=#hex} with only the colour as an attribute, never a style', () => {
    expect(renderGuideMarkdown('A [relic]{color=#B8714A} and [two words]{color=#f80}.')).toBe(
      '<p>A <span class="text-colour" data-text-colour="#b8714a">relic</span> and <span class="text-colour" data-text-colour="#ff8800">two words</span>.</p>\n',
    );
  });

  it('holds other marks and links, and stands in a link or raised text', () => {
    expect(renderGuideMarkdown('[**b** [a page](https://example.org)]{color=#c33}')).toBe(
      '<p><span class="text-colour" data-text-colour="#cc3333"><strong>b</strong> <a href="https://example.org" target="_blank" rel="noopener noreferrer">a page</a></span></p>\n',
    );
    expect(renderGuideMarkdown('[[a page]{color=#c33}](https://example.org)')).toBe(
      '<p><a href="https://example.org" target="_blank" rel="noopener noreferrer"><span class="text-colour" data-text-colour="#cc3333">a page</span></a></p>\n',
    );
    expect(renderGuideMarkdown('Cellar^[AB]{color=#82c936}^')).toBe(
      '<p>Cellar<sup><span class="text-colour" data-text-colour="#82c936">AB</span></sup></p>\n',
    );
    const cell = renderGuideMarkdown(
      '| A |\n| - |\n| [x y]{color=#0f0}<br>\\|\\|[z]{color=#00f}\\|\\| |',
    );
    expect(cell).toContain(
      '<td><span class="text-colour" data-text-colour="#00ff00">x y</span><br>\n<button type="button" class="hidden-text-show" data-hidden-show="1">Show hidden text</button><span class="hidden-text" data-hidden-part="1" hidden=""><span class="text-colour" data-text-colour="#0000ff">z</span></span></td>',
    );
    expect(guideSearchText('[x y]{color=#0f0} and ||[z]{color=#00f}||')).toBe('x y and');
  });

  it('takes nothing but # and three or six hexadecimal digits right after the words', () => {
    for (const text of [
      '[x]{color=red}',
      '[x] {color=#fff}',
      '[x]{color=#ffff}',
      '[x]{ color=#fff}',
      '[x]{color=#fff;background:red}',
      '[x]{style="color:red"}',
      '[]{color=#fff}',
      '\\[x]{color=#fff}',
      '`[x]{color=#fff}`',
    ]) {
      expect(renderGuideMarkdown(text), text).not.toContain('text-colour');
    }
  });

  it('stays safe: no attribute, style or tag gets in through a colour', () => {
    const html = renderGuideMarkdown(
      '[x]{color=#f00" onmouseover="alert(1)} [y]{color=#f00 style=x} [<img src=x onerror=alert(1)>]{color=#123} [[z](javascript:alert(1))]{color=#123}',
    );
    // Only the tags and attributes the renderer makes; the rest is text.
    expect(html).not.toMatch(/<img|<[^>]*\s(?:on\w+|style)=|href="javascript/);
    expect(html).toContain('<span class="text-colour" data-text-colour="#112233">&lt;img');
  });
});

describe('faint words', () => {
  it('shows [words]{faint} faint, with no colour of the page, and only that word in the braces', () => {
    expect(renderGuideMarkdown('| ID |\n| --- |\n| [5.100.]{faint}130 |')).toContain(
      '<td><span class="text-faint" data-text-faint="">5.100.</span>130</td>',
    );
    expect(renderGuideMarkdown('[[red]{color=#c33}]{faint}')).toBe(
      '<p><span class="text-faint" data-text-faint=""><span class="text-colour" data-text-colour="#cc3333">red</span></span></p>\n',
    );
    for (const text of [
      '[x]{Faint}',
      '[x] {faint}',
      '[x]{faint=1}',
      '\\[x]{faint}',
      '`[x]{faint}`',
    ]) {
      expect(renderGuideMarkdown(text), text).not.toContain('text-faint');
    }
    // Searched as the words they are.
    expect(guideSearchText('[5.100.]{faint}130')).toBe('5.100.130');
  });
});

describe('pictures side by side, and aligned cells', () => {
  const pictures = new Map([
    ['demo:picture:icon', { url: 'https://app.test/packs/demo/pictures/icon.png' }],
    ['demo:picture:bar', { url: 'https://app.test/packs/demo/pictures/bar.png' }],
  ]);
  const options = { picture: (id: string) => pictures.get(id) ?? null };
  const runs = (html: string) => html.match(/guide-picture-run/gu)?.length ?? 0;

  it('keeps pictures written with nothing between them together, a link around one or not', () => {
    const cell = renderGuideMarkdown(
      '| Icon |\n| --- |\n| [![A pony](demo:picture:icon "=45x45")](demo:guide:pony)![2 rooms](demo:picture:bar "=10x45") |',
      options,
    );
    expect(cell).toMatch(
      /<td><span class="guide-picture-run"><span class="app-link-missing"><span class="guide-picture inline">.*<\/span><\/span><span class="guide-picture inline">.*<\/span><\/span><\/td>/u,
    );
    expect(
      runs(renderGuideMarkdown('![a](demo:picture:icon)![b](demo:picture:bar) and more', options)),
    ).toBe(1);
    // A space, a word or a picture not in the pack between them: no run.
    expect(
      runs(renderGuideMarkdown('![a](demo:picture:icon) ![b](demo:picture:bar)', options)),
    ).toBe(0);
    expect(
      runs(renderGuideMarkdown('![a](demo:picture:icon)x![b](demo:picture:bar)', options)),
    ).toBe(0);
    expect(
      runs(renderGuideMarkdown('![a](demo:picture:icon)![c](demo:picture:none)', options)),
    ).toBe(0);
    expect(runs(renderGuideMarkdown('![a](demo:picture:icon)', options))).toBe(0);
    // Three in a row are one run.
    expect(
      runs(
        renderGuideMarkdown(
          '![a](demo:picture:icon)![b](demo:picture:bar)![a](demo:picture:icon)',
          options,
        ),
      ),
    ).toBe(1);
  });

  it('writes the alignment a column states as data-align, never a style', () => {
    const html = renderGuideMarkdown(
      '| a | b | c | d |\n| :-- | :-: | --: | --- |\n| 1 | 2 | 3 | 4 |',
    );
    expect(html).not.toContain('style=');
    expect(html).toContain('<th data-align="left">a</th>');
    expect(html).toContain('<th data-align="center">b</th>');
    expect(html).toContain('<td data-align="right">3</td>');
    expect(html).toContain('<td>4</td>');
  });
});

describe('pictures', () => {
  const pictures = new Map([
    [
      'demo:picture:gate',
      { url: 'https://app.test/packs/demo/pictures/gate.png', caption: 'The gate', credit: 'Ann' },
    ],
  ]);
  const options = { picture: (id: string) => pictures.get(id) ?? null };

  it('shows a picture of the pack by its id, with its caption and credit', () => {
    const html = renderGuideMarkdown('See ![the old gate](demo:picture:gate).', options);
    expect(html).toContain(
      '<img src="https://app.test/packs/demo/pictures/gate.png" alt="the old gate" loading="lazy" decoding="async">',
    );
    expect(html).toContain('<span class="guide-picture-note">The gate · Ann</span>');
  });

  it('shows a picture at the size its title gives, a small one in the line of text', () => {
    const small = renderGuideMarkdown(
      'Found in ![the gate](demo:picture:gate "=28x13") only.',
      options,
    );
    expect(small).toContain(
      '<span class="guide-picture inline"><img src="https://app.test/packs/demo/pictures/gate.png" alt="the gate" width="28" height="13" title="The gate" loading="lazy" decoding="async"></span>',
    );
    // No line under a picture in the line of text.
    expect(small).not.toContain('guide-picture-note');
    const large = renderGuideMarkdown('![the gate](demo:picture:gate "=300")', options);
    expect(large).toContain('<span class="guide-picture sized"><img');
    expect(large).toContain('alt="the gate" width="300" loading="lazy"');
    expect(large).toContain('<span class="guide-picture-note">The gate · Ann</span>');
    // Any other title is not a size.
    for (const title of ['28x13', '=0x5', '=28x', '=12345', 'The gate', '= 28']) {
      const html = renderGuideMarkdown(`![the gate](demo:picture:gate "${title}")`, options);
      expect(html).toContain('<span class="guide-picture"><img');
      expect(html).not.toMatch(/ width=/);
    }
    expect(shownSize('=28x13')).toEqual({ width: 28, height: 13 });
    expect(shownSize('=28')).toEqual({ width: 28 });
    expect(isInlinePicture({ width: 200, height: 48 })).toBe(true);
    expect(isInlinePicture({ width: 200, height: 49 })).toBe(false);
    expect(isInlinePicture({ width: 40 })).toBe(true);
    expect(isInlinePicture(null)).toBe(false);
  });

  it('never loads any other picture: it shows what it shows in words', () => {
    const html = renderGuideMarkdown(
      '![a tracking pixel](https://example.test/p.png) ![gone](demo:picture:gone) ![](demo:picture:none) ![a map](demo:loc:0412) ![*x*](//example.test/p.png "t")',
      options,
    );
    expect(html).not.toContain('<img');
    expect(html).not.toContain('example.test');
    expect(html).toContain('<span class="picture-alt">a tracking pixel</span>');
    expect(html).toContain('<span class="picture-alt">gone</span>');
    expect(html).toContain('<span class="picture-alt">a map</span>');
    expect(html).toContain('<span class="picture-alt">x</span>');
  });

  it('shows nothing but words without the pack’s pictures', () => {
    expect(renderGuideMarkdown('![the old gate](demo:picture:gate)')).toBe(
      '<p><span class="picture-alt">the old gate</span></p>\n',
    );
  });

  it('escapes what it writes', () => {
    const odd = {
      picture: () => ({ url: 'x" onerror="alert(1)', caption: '<b>c</b>' }),
    };
    const html = renderGuideMarkdown('![a"b](demo:picture:gate)', odd);
    expect(html).not.toContain('onerror="alert');
    expect(html).toContain('alt="a&quot;b"');
    expect(html).toContain('&lt;b&gt;c&lt;/b&gt;');
  });

  it('shows a picture’s copy for pages and names its file for the larger view', () => {
    const kept = {
      picture: () => ({
        url: 'https://app.test/packs/demo/pictures/gate.page.png',
        fullUrl: 'https://app.test/packs/demo/pictures/gate.png',
      }),
    };
    for (const title of ['', ' "=28x13"', ' "=300"']) {
      const html = renderGuideMarkdown(`![the gate](demo:picture:gate${title})`, kept);
      expect(html).toContain(
        '<img src="https://app.test/packs/demo/pictures/gate.page.png" data-full="https://app.test/packs/demo/pictures/gate.png" alt="the gate"',
      );
    }
    // A picture with no copy for pages names no second file.
    expect(renderGuideMarkdown('![the gate](demo:picture:gate)', options)).not.toContain(
      'data-full',
    );
  });

  it('hides a picture inside hidden text with it', () => {
    const html = renderGuideMarkdown('Look: ||![the gate](demo:picture:gate)||', options);
    expect(html).toMatch(
      /<span class="hidden-text" data-hidden-part="1" hidden=""><span class="guide-picture"><img/,
    );
  });
});

describe('guideSearchText', () => {
  it('reads the words as shown, without hidden text, targets or marks', () => {
    expect(
      guideSearchText(
        '## Tower\n\nClimb [the stairs](demo:loc:1) ![a bell](demo:picture:bell) and `code`.\n\n| A | B |\n| - | - |\n| one | \\|\\|two\\|\\| |\n\n||Whole\n\nparagraphs||\n\n    indented || code\n\nend ||secret||',
      ),
    ).toBe('Tower Climb the stairs a bell and code. A B one indented || code end');
  });

  it('pairs bars as the page does', () => {
    expect(guideSearchText('a ||b|| c || d')).toBe('a c || d');
    expect(guideSearchText('```\n||\n```\n\n||secret|| shown')).toBe('|| shown');
  });
});

describe('links to a tool of the game’s site', () => {
  const toolLink = (href: string) => href.startsWith('https://guides.example.org/lq/lqplanner/');

  it('are the web links they were, shown as buttons and marked', () => {
    const html = renderGuideMarkdown(
      '- Archer\n- [Open in planner](https://guides.example.org/lq/lqplanner/ab12#x9)\n\n[a guide](https://guides.example.org/lq/guides/x)',
      { toolLink },
    );
    expect(html).toContain(
      '<a href="https://guides.example.org/lq/lqplanner/ab12#x9" class="tool-link" data-atlas-tool-link="" target="_blank" rel="noopener noreferrer">Open in planner</a>',
    );
    expect(html).toContain(
      '<a href="https://guides.example.org/lq/guides/x" target="_blank" rel="noopener noreferrer">a guide</a>',
    );
    // Without the option, no link is one.
    expect(renderGuideMarkdown('[x](https://guides.example.org/lq/lqplanner/ab12)')).not.toContain(
      'tool-link',
    );
  });
});

describe('sections', () => {
  const known = new Set(['demo:guide:walk', 'demo:loc:0412']);
  const options = { isAppTarget: (id: string) => known.has(id) };

  it('gives every heading a name from its words, a repeated one numbered', () => {
    const html = renderGuideMarkdown(
      '## Where to find\n\nText.\n\n### The *old* `well`\n\n## Where to find\n\n# Notes',
    );
    expect(html).toContain('<h2 data-section="where-to-find">Where to find</h2>');
    expect(html).toContain('<h3 data-section="the-old-well">');
    expect(html).toContain('<h2 data-section="where-to-find-2">Where to find</h2>');
    expect(html).toContain('<h1 data-section="notes">Notes</h1>');
  });

  it('lists the headings with their names and levels, the same as the page', () => {
    const source =
      '## Getting there ![a gate](demo:picture:gate)\n\n### On [foot](demo:guide:walk)\n\n||\n\n## The secret\n\n||\n\n## Getting there';
    expect(guideHeadings(source)).toEqual([
      { level: 2, words: 'Getting there', name: 'getting-there', hidden: false, listed: true },
      { level: 3, words: 'On foot', name: 'on-foot', hidden: false, listed: true },
      { level: 2, words: 'The secret', name: 'the-secret', hidden: true, listed: true },
      { level: 2, words: 'Getting there', name: 'getting-there-2', hidden: false, listed: true },
    ]);
    expect(renderGuideMarkdown(source)).toContain('data-section="getting-there-2"');
    expect(guideHeadings('No heading here.')).toEqual([]);
  });

  it('leaves a heading the page’s contents leave out off the list, shown without its mark', () => {
    const source =
      '## Skills\n\n### Setup {.unlisted}\n\n### **Setup** {.unlisted}\n\n## Gear {.unlisted} now\n\n## Changelog';
    expect(guideHeadings(source).map((h) => [h.words, h.name, h.listed])).toEqual([
      ['Skills', 'skills', true],
      ['Setup', 'setup', false],
      ['Setup', 'setup-2', false],
      ['Gear {.unlisted} now', 'gear-unlisted-now', true],
      ['Changelog', 'changelog', true],
    ]);
    const html = renderGuideMarkdown(source);
    expect(html).toContain('<h3 data-section="setup">Setup</h3>');
    expect(html).toContain('<h3 data-section="setup-2"><strong>Setup</strong></h3>');
    expect(html).not.toContain('{.unlisted}</h3>');
  });

  it('carries the section a link names, and does not show it as a tooltip', () => {
    const html = renderGuideMarkdown(
      '[by boat](demo:guide:walk "#By boat") and [the well](demo:guide:walk "Part 2")',
      options,
    );
    expect(html).toContain(
      '<button type="button" class="app-link" data-atlas-target="demo:guide:walk" data-atlas-section="by-boat">by boat</button>',
    );
    expect(html).toContain('title="Part 2">the well</button>');
    expect(html).not.toContain('title="#');
  });

  it('names a section only for a page', () => {
    const html = renderGuideMarkdown('[the well](demo:loc:0412 "#top")', options);
    expect(html).not.toContain('data-atlas-section');
    expect(html).toContain('title="#top"');
  });

  it('keeps saying a page was not read yet when its link names a section', () => {
    const html = renderGuideMarkdown('[runes](demo:guide:unread "#runes")', {
      ...options,
      unreadPage: 'This page has not been read yet',
    });
    expect(html).toContain('data-unread="" title="This page has not been read yet"');
    expect(html).not.toContain('#runes');
  });
});

describe('boxes of facts', () => {
  const BOX = [
    '| Ember blade | {box} |',
    '| --- | --- |',
    '| ![Ember blade](demo:picture:ember "=120x120") |  |',
    '| A short sword that **glows**. |  |',
    '| Type | [Swords](demo:guide:swords) |',
    '| **Damage** |  |',
    '| Base | 40 ([48]{color=#cc3300})^\\[1\\]^<br>a hit |',
    '|  |  |',
    '| Found in | \\|\\|Sunken shrine\\|\\| |',
  ].join('\n');
  const options = {
    isAppTarget: (id: string) => id === 'demo:guide:swords',
    picture: (id: string) =>
      id === 'demo:picture:ember' ? { url: 'https://app.test/ember.png', caption: 'Ember' } : null,
  };

  it('shows a table titled with {box} as a box: a title, lines across it, labels and values', () => {
    const html = renderGuideMarkdown(`${BOX}\n\nThe text beside it.`, options);
    expect(html).toContain('<aside class="guide-box" data-box="" aria-label="Ember blade">');
    expect(html).toContain(
      '<th colspan="2" class="guide-box-title" scope="colgroup">Ember blade</th>',
    );
    // The mark is no words of the page.
    expect(html).not.toContain('{box}');
    expect(html).toContain(
      '<td colspan="2" class="guide-box-wide"><span class="guide-picture sized">',
    );
    expect(html).toContain(
      '<td colspan="2" class="guide-box-wide">A short sword that <strong>glows</strong>.</td>',
    );
    expect(html).toContain(
      '<th scope="row" class="guide-box-label">Type</th>\n<td class="guide-box-value"><button type="button" class="app-link" data-atlas-target="demo:guide:swords">Swords</button></td>',
    );
    expect(html).toContain(
      '<th colspan="2" class="guide-box-heading" scope="colgroup"><strong>Damage</strong></th>',
    );
    // Colours, raised text and line breaks stay in a value; hidden text stays hidden.
    expect(html).toContain('<span class="text-colour" data-text-colour="#cc3300">48</span>');
    expect(html).toContain('<sup>[1]</sup><br>');
    expect(html).toContain('class="hidden-text-show"');
    // An empty row goes.
    expect(html.match(/<tr>/g)).toHaveLength(7);
    expect(html).toContain('</table>\n</aside>\n<p>The text beside it.</p>');
  });

  it('gives its labels no place among the headings, and its words to search', () => {
    expect(guideHeadings(`${BOX}\n\n## Details\n\nText`).map((h) => h.words)).toEqual(['Details']);
    expect(guideSearchText(BOX)).toBe(
      'Ember blade Ember blade A short sword that glows. Type Swords Damage Base 40 (48)[1] a hit Found in',
    );
  });

  it('leaves out the first row of a box without a title, and keeps any other table a table', () => {
    const untitled = renderGuideMarkdown('|  | {box} |\n| --- | --- |\n| Weight | 4 |');
    expect(untitled).not.toContain('<thead>');
    expect(untitled).not.toContain('aria-label');
    expect(untitled).toContain('<th scope="row" class="guide-box-label">Weight</th>');
    for (const table of [
      '| Ember blade | box |\n| --- | --- |\n| Type | Sword |',
      '| Ember blade | {box} | More |\n| --- | --- | --- |\n| Type | Sword | x |',
      '| {box} | Ember blade |\n| --- | --- |\n| Type | Sword |',
      '| Ember blade | `{box}` |\n| --- | --- |\n| Type | Sword |',
    ]) {
      expect(renderGuideMarkdown(table)).not.toContain('guide-box');
    }
  });

  it('hides a whole box between bars, and stays safe', () => {
    const hidden = renderGuideMarkdown(`||\n\n${BOX.split('\n').slice(0, -1).join('\n')}\n\n||`);
    expect(hidden).toMatch(
      /<aside class="guide-box" data-box="" aria-label="Ember blade" data-hidden-part="1" hidden="">/,
    );
    const unsafe = renderGuideMarkdown(
      '| <script>"x"</script> | {box} |\n| --- | --- |\n| <b onclick=x> | <img src=x> |',
    );
    expect(unsafe).toContain('aria-label="&lt;script&gt;“x”&lt;/script&gt;"');
    expect(unsafe).not.toMatch(/<(script|b|img)\b/);
  });

  it('can be left out of a page’s text, line by line', () => {
    expect(withoutBoxes(`${BOX}\n\nThe text.\n\n| A | B |\n| - | - |\n| 1 | 2 |`)).toBe(
      '\nThe text.\n\n| A | B |\n| - | - |\n| 1 | 2 |',
    );
  });
});

describe('tiles', () => {
  const options = {
    isAppTarget: (id: string) => id.startsWith('demo:guide:'),
    picture: (id: string) => ({ url: `https://app.test/${id}.png`, caption: 'A caption' }),
  };

  it('shows a list of pictures each with a name as a grid of tiles, the name under the picture', () => {
    const html = renderGuideMarkdown(
      [
        '- [![Gear](demo:picture:gear "=100x100")](demo:guide:gear) [Gear](demo:guide:gear)',
        '- ![Bosses](demo:picture:bosses)Bosses',
        '- ![Maps](demo:picture:maps "=178x100")',
      ].join('\n'),
      options,
    );
    expect(html).toMatch(/^<ul class="guide-tiles">/);
    expect(html).toContain(
      '</button><span class="guide-tile-words"> <button type="button" class="app-link" data-atlas-target="demo:guide:gear">Gear</button></span></li>',
    );
    expect(html).toContain('<span class="guide-tile-words">Bosses</span></li>');
    expect(html.match(/guide-tile-words/g)).toHaveLength(2);
  });

  it('keeps any other list a list: small pictures, more than a name, one item, hidden text', () => {
    for (const list of [
      '- ![a](demo:picture:a "=20x20") Gear\n- ![b](demo:picture:b "=20x20") Bosses',
      `- ![a](demo:picture:a) Gear\n- ![b](demo:picture:b) ${'many words '.repeat(8)}`,
      '- ![a](demo:picture:a) Gear',
      '- ![a](demo:picture:a) Gear\n- Bosses',
      '- ![a](demo:picture:a) ||Gear||\n- ![b](demo:picture:b) Bosses',
      '- ![a](demo:picture:a) Gear\n  - inner\n- ![b](demo:picture:b) Bosses',
      '1. ![a](demo:picture:a) Gear\n2. ![b](demo:picture:b) Bosses',
    ]) {
      expect(renderGuideMarkdown(list, options)).not.toContain('guide-tiles');
    }
  });
});

describe('videos', () => {
  const video = (id: string) =>
    id === 'demo:video:crossing'
      ? {
          id,
          title: 'The crossing',
          url: 'packs/demo/videos/crossing.mp4',
          posterUrl: null,
          webUrl: 'https://clips.example.org/watch/crossing',
          site: 'Clips',
        }
      : id === 'demo:video:gone'
        ? {
            id,
            title: 'Gone',
            url: null,
            posterUrl: null,
            webUrl: 'https://clips.example.org/watch/gone',
            site: 'Clips',
          }
        : null;
  const options = { isAppTarget: (id: string) => video(id) !== null, video };

  it('links to a moment of a video, the moment no tooltip', () => {
    const html = renderGuideMarkdown(
      '[the bridge](demo:video:crossing "@12:34") and [the boss](demo:video:crossing "#the-boss") and [it](demo:video:crossing "A tip")',
      options,
    );
    expect(html).toContain('data-atlas-target="demo:video:crossing" data-atlas-moment="@12:34"');
    expect(html).toContain('data-atlas-moment="#the-boss"');
    expect(html).not.toContain('title="@12:34"');
    expect(html).toContain('title="A tip"');
  });

  it('shows a video kept as a player, and one not kept as a tile that opens it on the web', () => {
    const kept = renderGuideMarkdown('![the crossing](demo:video:crossing)', options);
    expect(kept).toContain('<video controls preload="none"');
    expect(kept).toContain('src="packs/demo/videos/crossing.mp4"');
    const gone = renderGuideMarkdown('![gone](demo:video:gone)', options);
    expect(gone).toContain('href="https://clips.example.org/watch/gone"');
    expect(gone).not.toContain('<video');
    expect(renderGuideMarkdown('![nothing](demo:video:none)', options)).toContain('picture-alt');
  });
});

describe('videos a page shows from a video site', () => {
  const kept = 'https://clips.example.org/watch/crossing';
  const pageVideo = (href: string) => (href === kept ? 'demo:video:crossing' : null);

  it('makes a line that is only a link to a video kept a place for its player, the link inside', () => {
    for (const line of [
      `*Video:* [The crossing](${kept})`,
      `_Video:_ [The crossing](${kept})`,
      `**Clip:** [The crossing](${kept})`,
      `Video: [The crossing](${kept})`,
      `[The crossing](${kept})`,
    ]) {
      const html = renderGuideMarkdown(`Before.\n\n${line}\n\nAfter.`, { pageVideo });
      expect(html).toContain(
        '<div class="guide-page-video" data-atlas-page-video="demo:video:crossing">',
      );
      expect(html).toContain(`href="${kept}"`);
      expect(html).toContain('<p>Before.</p>');
      expect(html).toContain('<p>After.</p>');
    }
  });

  it('leaves a link in a sentence, a video not kept, and a page without the option as they are', () => {
    const sentence = renderGuideMarkdown(`See [the crossing](${kept}) first.`, { pageVideo });
    expect(sentence).not.toContain('data-atlas-page-video');
    const other = renderGuideMarkdown('*Video:* [Gone](https://clips.example.org/watch/gone)', {
      pageVideo,
    });
    expect(other).not.toContain('data-atlas-page-video');
    expect(other).toContain('<p><em>Video:</em>');
    expect(renderGuideMarkdown(`*Video:* [The crossing](${kept})`)).not.toContain(
      'data-atlas-page-video',
    );
    const two = renderGuideMarkdown(`[One](${kept}) [Two](${kept})`, { pageVideo });
    expect(two).not.toContain('data-atlas-page-video');
  });
});
