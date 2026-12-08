import { describe, expect, it } from 'vitest';
import { toolLinkFits } from './toolLinks';

const LINKS = [{ hosts: ['guides.example.org'], address: '/lq/*planner/**' }];

describe('links to the tools of a game’s site', () => {
  it('fit by host and whole path, whatever their query and #', () => {
    expect(toolLinkFits(LINKS, 'https://guides.example.org/lq/lqplanner/ab12#x9')).toBe(true);
    expect(toolLinkFits(LINKS, 'http://www.guides.example.org/lq/lqplanner/ab12/?a=1')).toBe(true);
    expect(toolLinkFits(LINKS, 'https://guides.example.org/lq/guides/reed-archer')).toBe(false);
    expect(toolLinkFits(LINKS, 'https://other.example.org/lq/lqplanner/ab12')).toBe(false);
    expect(toolLinkFits(LINKS, 'lq/lqplanner/ab12')).toBe(false);
    expect(toolLinkFits([], 'https://guides.example.org/lq/lqplanner/ab12')).toBe(false);
  });
});
