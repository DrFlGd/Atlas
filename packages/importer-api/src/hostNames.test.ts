import { describe, expect, it } from 'vitest';
import { checkSiteRules, fileHostProblem, isHostOrWildcard, isNamedHost } from './index';

describe('hosts named in full or as every host under a domain', () => {
  it('matches a host, with or without www., and every host under *. and a domain', () => {
    const named = ['files.example.org', '*.pictures.example.net'];
    expect(isNamedHost('files.example.org', named)).toBe(true);
    expect(isNamedHost('www.files.example.org', named)).toBe(true);
    expect(isNamedHost('Files.Example.org', named)).toBe(true);
    expect(isNamedHost('a.pictures.example.net', named)).toBe(true);
    expect(isNamedHost('a.b.pictures.example.net', named)).toBe(true);
    // The domain itself is not under it, nor a host whose name only ends the same.
    expect(isNamedHost('pictures.example.net', named)).toBe(false);
    expect(isNamedHost('otherpictures.example.net', named)).toBe(false);
    expect(isNamedHost('a.files.example.org', named)).toBe(false);
  });

  it('takes *. only before a domain of the site', () => {
    for (const ok of ['img.example.org', '*.example.org', '*.cdn.example.org', '*.example.co.uk']) {
      expect(fileHostProblem(ok), ok).toBe(null);
      expect(isHostOrWildcard(ok), ok).toBe(true);
    }
    for (const wrong of [
      '*',
      '*.',
      '*.org',
      '*.co.uk',
      '*.com.au',
      'img*.example.org',
      'img.*.example.org',
      '*.*.example.org',
      '*example.org',
      '*.www.example.org',
      '*.Example.org',
    ]) {
      expect(fileHostProblem(wrong), wrong).not.toBe(null);
    }
    expect(isHostOrWildcard('*')).toBe(false);
    expect(isHostOrWildcard('*.org')).toBe(false);
    expect(isHostOrWildcard('*.co.uk')).toBe(false);
  });

  it('is allowed in pictures.hosts, never in site.hosts', () => {
    const file = (siteHosts: string[], pictureHosts: string[], minor = 1) => ({
      format: 'atlas-site-rules',
      version: 1,
      minor,
      site: { id: 'example-guides', name: 'Example Guides', hosts: siteHosts },
      parts: [
        {
          type: 'guide',
          reader: 'rules',
          start: '/{game}',
          pages: { include: ['/{game}', '/{game}/guides/*'] },
          contents: { from: 'links' },
          order: { from: 'menu' },
          article: { content: '#guide-text', title: 'h1' },
          reading: { ways: ['fetch'] },
          pictures: { hosts: pictureHosts },
        },
      ],
    });
    expect(checkSiteRules(file(['guides.example.org'], ['*.example.org'])).ok).toBe(true);
    const site = checkSiteRules(file(['*.example.org'], []));
    expect(site.ok ? [] : site.problems.map((problem) => problem.field)).toEqual(['site.hosts[0]']);
    // A file of 1.0 cannot hold one: an older app would refuse it host by host.
    const older = checkSiteRules(file(['guides.example.org'], ['*.example.org'], 0));
    expect(older.ok ? [] : older.problems).toEqual([
      {
        field: 'parts[0].pictures.hosts[0]',
        message:
          'is written with *., which version 1.1 of the format adds: the file says so with "minor": 1',
      },
    ]);
    const bare = checkSiteRules(file(['guides.example.org'], ['*']));
    expect(bare.ok ? [] : bare.problems.map((problem) => problem.field)).toEqual([
      'parts[0].pictures.hosts[0]',
    ]);
  });
});
