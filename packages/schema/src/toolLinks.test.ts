import { describe, expect, it } from 'vitest';
import { manifestSchema, packReadSchemas, toolLinkAddressProblem, type ToolLink } from './index';
import { makeFixturePack } from './testing/fixture';

const PLANNER: ToolLink = { hosts: ['guides.example.org'], address: '/lq/*planner/**' };

describe('links to the tools of a game’s site, in the manifest', () => {
  it('writes and reads them, and a manifest without them as before', () => {
    const pack = makeFixturePack();
    const manifest = { ...pack.manifest, toolLinks: [PLANNER] };
    expect(manifestSchema.parse(manifest).toolLinks).toEqual([PLANNER]);
    expect(packReadSchemas.manifestSchema.parse(manifest).toolLinks).toEqual([PLANNER]);
    expect(manifestSchema.parse(pack.manifest)).not.toHaveProperty('toolLinks');
    expect(packReadSchemas.manifestSchema.parse(pack.manifest).toolLinks).toBe(undefined);
  });

  it('refuses a wrong entry when written, and leaves it out when read', () => {
    const pack = makeFixturePack();
    const wrong: unknown[] = [
      { ...PLANNER, hosts: [] },
      { ...PLANNER, hosts: ['www.guides.example.org'] },
      { ...PLANNER, address: 'planner' },
      { ...PLANNER, address: '/{game}/planner' },
      { ...PLANNER, words: 'Open' },
    ];
    for (const link of wrong) {
      const manifest = { ...pack.manifest, toolLinks: [link] };
      expect(manifestSchema.safeParse(manifest).success, JSON.stringify(link)).toBe(false);
    }
    const read = (toolLinks: unknown) =>
      packReadSchemas.manifestSchema.parse({ ...pack.manifest, toolLinks }).toolLinks;
    expect(read([PLANNER, { hosts: [], address: '/x' }, 7])).toEqual([PLANNER]);
    expect(read([{ ...PLANNER, later: true }])).toEqual([PLANNER]);
    expect(read('everything')).toBe(undefined);
  });

  it('checks the address of an entry', () => {
    expect(toolLinkAddressProblem('/lq/*planner/**')).toBeNull();
    expect(toolLinkAddressProblem('/a/***')).toMatch(/three/u);
    expect(toolLinkAddressProblem('/a?b')).toMatch(/path only/u);
  });
});
