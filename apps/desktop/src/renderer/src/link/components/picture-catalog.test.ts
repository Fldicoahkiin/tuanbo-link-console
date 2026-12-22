import { describe, expect, it } from 'vitest';
import { catalog, cuts, effectName, effects, isChoice } from './picture-catalog';

describe('picture catalog', () => {
  it('hides the newly added choreography while keeping particles and later effects', () => {
    expect(effects).not.toContain('ghostStep');
    expect(effects).not.toContain('queenEntrance');
    expect(effects).toContain('snow');
    expect(effects).toContain('slowShutter');
    expect(effects).toContain('frame16x9');
    expect(cuts).toContain('cutZoom');
    expect(isChoice('ghostStep')).toBe(false);
    expect(isChoice('snow')).toBe(true);
  });

  it('lists the four floating cards first in All, ahead of the particle effects', () => {
    const cards = ['floatingCards', 'flipCards', 'beatCards', 'risingCards'] as const;
    expect(effects.slice(0, cards.length)).toEqual(cards);
    for (const kind of cards) {
      expect(isChoice(kind)).toBe(true);
      expect(effects).toContain(kind);
      expect(catalog[kind][0]).toBe('悬浮卡片');
    }
    expect(isChoice('drumDrop')).toBe(false);
  });

  it('keeps names for hidden effects already saved in a project', () => {
    expect(catalog.ghostStep[1]).toBe('瞬影分身');
    expect(effectName('ghostStep')).toBe('瞬影分身');
  });
});
