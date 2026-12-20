import { StudioState, normalizeState } from './state';

/**
 * Opening a design from a link replaces the design on screen, and the site
 * autosaves whatever is on screen. So the design a link replaces is kept
 * here, in its own slot, until the next link is opened: one step back.
 */
export const PREVIOUS_KEY = 'fluted-glass-studio.previous.v1';

/** Keep `current` as the design to go back to. With nothing to keep, the slot is emptied. */
export function stashPrevious(current: StudioState | null, storage: Pick<Storage, 'setItem' | 'removeItem'>): void {
  try {
    if (current) storage.setItem(PREVIOUS_KEY, JSON.stringify(current));
    else storage.removeItem(PREVIOUS_KEY);
  } catch {
    /* storage full / private mode: the link still opens, there is just no way back */
  }
}

/** Take the kept design out of the slot. Null when there is none or it cannot be read. */
export function takePrevious(storage: Pick<Storage, 'getItem' | 'removeItem'>): StudioState | null {
  try {
    const raw = storage.getItem(PREVIOUS_KEY);
    storage.removeItem(PREVIOUS_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? normalizeState(parsed) : null;
  } catch {
    return null;
  }
}
