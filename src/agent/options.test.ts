import { describe, expect, it } from 'vitest';
import { options } from './options';

describe('options (page-free module)', () => {
  it('lists formats, starters, saved names and a guide', () => {
    const o = options(['Mine']);
    expect(o.formats).toHaveLength(6);
    expect(o.starters).toHaveLength(8);
    expect(o.saved).toEqual(['Mine']);
    expect(o.guide.length).toBeGreaterThan(0);
  });
});
