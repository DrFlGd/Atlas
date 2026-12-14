import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../desktop', () => ({ desktop: null }));

const { SectionBoundary, StoppedPart } = await import('./SectionBoundary');

describe('SectionBoundary', () => {
  it('stops the part on an error', () => {
    expect(SectionBoundary.getDerivedStateFromError()).toEqual({ stopped: true });
  });

  it('draws its part while nothing went wrong', () => {
    const html = renderToStaticMarkup(
      <SectionBoundary part="Lists">
        <p>The lists</p>
      </SectionBoundary>,
    );
    expect(html).toBe('<p>The lists</p>');
  });

  it('says the part stopped, with Reload it, in plain words', () => {
    const html = renderToStaticMarkup(<StoppedPart part="Progress" onReload={() => undefined} />);
    expect(html).toContain('This part stopped working');
    expect(html).toContain('Progress met an error and stopped. The rest of Atlas keeps working.');
    expect(html).toContain('Reload it');
    expect(html).toContain('data-part="Progress"');
  });
});
