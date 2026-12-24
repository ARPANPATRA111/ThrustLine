// The keyboard actions a player can rebind, and how their changes combine with the defaults.

export type Action = 'left' | 'right' | 'jet' | 'down' | 'fire' | 'melee' | 'grenade' | 'swap' | 'reload' | 'emote' | 'chat';

/** In the order the settings panel lists them. */
export const ACTIONS: { id: Action; label: string }[] = [
  { id: 'left', label: 'Move left' },
  { id: 'right', label: 'Move right' },
  { id: 'jet', label: 'Jetpack' },
  { id: 'down', label: 'Drop through' },
  { id: 'fire', label: 'Fire' },
  { id: 'melee', label: 'Knife' },
  { id: 'grenade', label: 'Grenade' },
  { id: 'swap', label: 'Swap weapon' },
  { id: 'reload', label: 'Reload' },
  { id: 'emote', label: 'Emote' },
  { id: 'chat', label: 'Quick chat' },
];

export const DEFAULT_KEYS: Record<Action, string> = {
  left: 'KeyA', right: 'KeyD', jet: 'KeyW', down: 'KeyS', fire: 'KeyE', melee: 'KeyT', grenade: 'KeyG', swap: 'KeyF', reload: 'KeyR', emote: 'KeyQ', chat: 'KeyC',
};

/**
 * The player's own keys over the defaults. When a default is taken by one of their keys, that
 * action moves to a default key nobody uses, so every action always has a key of its own.
 */
export function resolveKeys(own: Partial<Record<Action, string>>): Record<Action, string> {
  const out = {} as Record<Action, string>;
  const used = new Set<string>();
  const left: Action[] = [];
  for (const { id } of ACTIONS) {
    const key = own[id];
    if (key && !used.has(key)) {
      out[id] = key;
      used.add(key);
    } else {
      left.push(id);
    }
  }
  const homeless = left.filter((id) => {
    if (used.has(DEFAULT_KEYS[id])) return true;
    out[id] = DEFAULT_KEYS[id];
    used.add(DEFAULT_KEYS[id]);
    return false;
  });
  const spare = Object.values(DEFAULT_KEYS).filter((k) => !used.has(k));
  for (const id of homeless) out[id] = spare.shift()!;
  return out;
}

/** Short text for a key code ("KeyW" -> "W"). */
export function keyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  const names: Record<string, string> = {
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ShiftLeft: 'Shift', ShiftRight: 'Shift',
    ControlLeft: 'Ctrl', ControlRight: 'Ctrl', AltLeft: 'Alt', AltRight: 'Alt',
  };
  return names[code] ?? code;
}
