import { describe, expect, it } from 'vitest';
import {
  cssName,
  isGeneratedName,
  lastingClasses,
  pickFieldsOfPart,
  previewInWords,
  selectorCandidates,
  type PickNode,
} from './selectorPick';

const node = (
  tag: string,
  parent: PickNode | null,
  more: Partial<Omit<PickNode, 'tag' | 'parent'>> = {},
): PickNode => ({ tag, id: null, classes: [], nth: 1, ofType: 1, parent, ...more });

describe('choosing a part of a saved page', () => {
  it('tells names a person gave from names a tool made up', () => {
    for (const name of ['article-body', 'mw-content-text', 'pageTitleText', 'col-md-6', 'main']) {
      expect(isGeneratedName(name), name).toBe(false);
    }
    for (const name of [
      'css-1q2w3e',
      'sc-bdfBwQ',
      'Title__x7Kq2',
      '_3fZx8',
      'jsx-2836',
      ':r1:',
      'ember123',
      'a8f3k2',
      'item-48213',
    ]) {
      expect(isGeneratedName(name), name).toBe(true);
    }
    expect(lastingClasses(['body', 'active', 'css-1q2w3e', 'is-wide'])).toEqual([
      'body',
      'is-wide',
    ]);
  });

  it('names an element by its id, then its lasting classes, then the parts around it, positions last', () => {
    const body = node('body', null);
    const main = node('main', body, { id: 'content' });
    const div = node('div', main, { classes: ['css-9x8y7z', 'article-body'] });
    expect(selectorCandidates(div).slice(0, 3)).toEqual([
      '.article-body',
      'div.article-body',
      '#content .article-body',
    ]);
    const plain = node('div', main, { nth: 2, ofType: 3, classes: ['sc-bdfBwQ'] });
    const candidates = selectorCandidates(plain);
    expect(candidates).toEqual(['#content > div:nth-of-type(2)', 'main > div:nth-of-type(2)']);
    const lost = node('p', node('div', body, { nth: 3, ofType: 4 }), { nth: 2, ofType: 2 });
    expect(selectorCandidates(lost).at(-1)).toBe('body > div:nth-of-type(3) > p:nth-of-type(2)');
  });

  it('writes names a selector reads as one name', () => {
    expect(cssName('a.b')).toBe('a\\.b');
    expect(cssName('1st')).toBe('\\31 st');
  });

  it('offers the selector fields of a part read by rules, lists added to', () => {
    const fields = pickFieldsOfPart(0);
    expect(fields[0]).toEqual({
      id: 'parts[0].article.content',
      label: 'The article text',
      list: false,
      path: ['parts', 0, 'article', 'content'],
    });
    expect(fields.find((f) => f.id === 'parts[0].article.remove')?.list).toBe(true);
    expect(previewInWords({ words: 'Hello', headings: 1, pictures: 0, links: 2 })).toBe(
      '“Hello” (1 heading, 0 pictures, 2 links)',
    );
  });
});
