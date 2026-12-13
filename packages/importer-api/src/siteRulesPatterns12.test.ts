import { describe, expect, it } from 'vitest';
import {
  checkSiteRules,
  patternMatches,
  patternPieces,
  patternProblem,
  piecesOf,
  type SiteRulesProblem,
} from './index';

/** A made-up site of user builds, with a list of its best builds. */
const PART = {
  type: 'wiki',
  reader: 'rules',
  start: '/{game}',
  pages: {
    include: ['/{game}', '/{game}/**'],
    exclude: ['/{game}/builds', '/users/**'],
  },
  contents: { from: 'links' },
  article: { content: 'main article', title: 'h1' },
  reading: { ways: ['window', 'browse'], pauseMs: 5000 },
};

function fileWith(change: (part: Record<string, unknown>) => void, minor?: number) {
  const part: Record<string, unknown> = structuredClone(PART);
  change(part);
  return {
    format: 'atlas-site-rules',
    version: 1,
    ...(minor === undefined ? {} : { minor }),
    site: { id: 'example-builds', name: 'Example Builds', hosts: ['builds.example.org'] },
    parts: [part],
  };
}

function problems(value: unknown): SiteRulesProblem[] {
  const result = checkSiteRules(value);
  return result.ok ? [] : result.problems;
}

const fields = (value: unknown) => problems(value).map((problem) => problem.field);

describe('the mark {number} of an address pattern', () => {
  it('stands for one whole part of the path made of digits only', () => {
    const cases: [string, string[], string[]][] = [
      ['/{number}', ['/1', '/902507', '/902507/'], ['/', '/a1', '/1a', '/1/2', '/-1', '/1.5']],
      ['/lantern-quest/{number}', ['/lantern-quest/42'], ['/lantern-quest/top', '/lantern-quest']],
      ['/{number}/{number}', ['/1/22'], ['/1', '/1/b']],
      ['/builds/{number}/**', ['/builds/7/notes', '/builds/7/a/b'], ['/builds/x/notes']],
    ];
    for (const [pattern, yes, no] of cases) {
      expect(patternProblem(pattern), pattern).toBeNull();
      for (const path of yes)
        expect(patternMatches(pattern, path), `${pattern} ${path}`).toBe(true);
      for (const path of no)
        expect(patternMatches(pattern, path), `${pattern} ${path}`).toBe(false);
    }
  });

  it('names nothing beside the named pieces', () => {
    expect(patternPieces('/{game}/{number}', '/lantern-quest/12')).toEqual({
      game: 'lantern-quest',
    });
    expect(piecesOf('/{game}/{number}', true)).toEqual({ pieces: ['game'], problem: null });
  });

  it('is a whole part of the path, and never part of an address of one page', () => {
    expect(patternProblem('/build-{number}')).toMatch(/\{number\}/u);
    expect(patternProblem('/{numbers}')).toMatch(/\{number\}/u);
    expect(piecesOf('/{game}/{number}').problem).toMatch(/only in an address pattern/u);
    const start = fileWith((part) => {
      part.start = '/{game}/{number}';
    }, 2);
    expect(fields(start)).toEqual(['parts[0].start']);
  });

  it('is of version 1.2: a file that holds it says "minor": 2', () => {
    const marked = (minor?: number) =>
      fileWith((part) => {
        (part.pages as { exclude: string[] }).exclude.push('/{game}/{number}');
        part.menu = { sections: [{ title: 'Builds', pages: ['/{game}/{number}'] }] };
      }, minor);
    expect(problems(marked(1))).toEqual([
      {
        field: 'parts[0].pages.exclude[2]',
        message:
          'holds {number}, which version 1.2 of the format adds: the file says so with "minor": 2',
      },
      {
        field: 'parts[0].menu.sections[0].pages[0]',
        message:
          'holds {number}, which version 1.2 of the format adds: the file says so with "minor": 2',
      },
    ]);
    expect(problems(marked(2))).toEqual([]);
    expect(problems(fileWith((part) => part))).toEqual([]);
  });
});

describe('pages.onlyFrom: a type of page followed only from some pages', () => {
  const onlyTop = (minor?: number, from: unknown = ['/{game}/top']) =>
    fileWith((part) => {
      (part.pages as Record<string, unknown>).onlyFrom = [{ pages: '/{game}/{number}', from }];
    }, minor);

  it('takes the pages and the pages they are followed from, in version 1.2', () => {
    expect(problems(onlyTop(2))).toEqual([]);
    expect(problems(onlyTop(2, ['/{game}/top', '/{game}/top/*']))).toEqual([]);
    expect(fields(onlyTop(1))).toEqual([
      'parts[0].pages.onlyFrom[0].pages',
      'parts[0].pages.onlyFrom',
    ]);
  });

  it('is checked strictly', () => {
    expect(fields(onlyTop(2, []))).toEqual(['parts[0].pages.onlyFrom[0].from']);
    expect(fields(onlyTop(2, ['top']))).toEqual(['parts[0].pages.onlyFrom[0].from[0]']);
    expect(fields(onlyTop(2, ['/{game}/top?page=*']))).toEqual([
      'parts[0].pages.onlyFrom[0].from[0]',
    ]);
    expect(fields(onlyTop(2, ['/{game}/top', '/{game}/top']))).toEqual([
      'parts[0].pages.onlyFrom[0].from[1]',
    ]);
    expect(fields(onlyTop(2, ['/{game}/{number}']))).toEqual([
      'parts[0].pages.onlyFrom[0].from[0]',
    ]);
    expect(fields(onlyTop(2, ['/{guide}/top']))).toEqual(['parts[0].pages.onlyFrom[0].from[0]']);
    const extra = fileWith((part) => {
      (part.pages as Record<string, unknown>).onlyFrom = [
        { pages: '/{game}/{number}', from: ['/{game}/top'], also: true },
      ];
    }, 2);
    expect(fields(extra)).toEqual(['parts[0].pages.onlyFrom[0].also']);
  });
});
