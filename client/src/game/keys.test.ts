import { describe, expect, it } from 'vitest';
import { ACTIONS, DEFAULT_KEYS, resolveKeys } from './keys';

describe('resolveKeys', () => {
  it('gives the defaults to a player who changed nothing', () => {
    expect(resolveKeys({})).toEqual(DEFAULT_KEYS);
    expect(DEFAULT_KEYS.reload).toBe('KeyR');
  });

  it('gives every default a key of its own', () => {
    expect(new Set(Object.values(DEFAULT_KEYS)).size).toBe(ACTIONS.length);
  });

  it('keeps a key the player chose and moves the action that had it', () => {
    const keys = resolveKeys({ melee: 'KeyR' });
    expect(keys.melee).toBe('KeyR');
    expect(keys.reload).toBe('KeyT');
  });

  it('never leaves two actions on one key', () => {
    for (const own of [{ jet: 'KeyR', reload: 'KeyR' }, { left: 'KeyD', right: 'KeyA' }, { fire: 'KeyF', swap: 'KeyE', chat: 'KeyW' }]) {
      const keys = resolveKeys(own);
      expect(Object.values(keys).every(Boolean)).toBe(true);
      expect(new Set(Object.values(keys)).size).toBe(ACTIONS.length);
    }
  });
});
