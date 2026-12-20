import { StudioState, normalizeState } from './state';

/**
 * Opening a design from a link replaces the design on screen, and the site
 * autosaves whatever is on screen. So the design a link replaces is kept
 * here, in its own slot, until the next link is opened: one step back.
 */
export const PREVIOUS_KEY = 'fluted-glass-studio.previous.v1';

/** Remembers the design the last link showed, to tell an untouched linked design from the user's own work. */
export const LINKED_KEY = 'fluted-glass-studio.linked.v1';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** A design as text, without the shape ids that change on every load. */
function fingerprint(state: StudioState): string {
  return JSON.stringify({ ...state, shapes: state.shapes.map(({ id: _id, ...rest }) => rest) });
}

/** Record the design a link has just put on screen. */
export function markLinked(shown: StudioState, storage: Pick<Storage, 'setItem'>): void {
  try {
    storage.setItem(LINKED_KEY, fingerprint(shown));
  } catch {
    /* storage full / private mode */
  }
}

export function hasPrevious(storage: Pick<Storage, 'getItem'>): boolean {
  try {
    return storage.getItem(PREVIOUS_KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * Keep `current`, the design a link is about to replace, as the one to go
 * back to. With nothing to keep, the slot is emptied.
 *
 * A design that itself came from a link and has not been edited is not the
 * user's work, so it never displaces what is already kept. Opening several
 * links in a row (or a page sending this tab from link to link) therefore
 * still leads back to the user's own design.
 */
export function stashPrevious(current: StudioState | null, storage: Store): void {
  try {
    if (current && hasPrevious(storage) && storage.getItem(LINKED_KEY) === fingerprint(current)) return;
    if (current) storage.setItem(PREVIOUS_KEY, JSON.stringify(current));
    else storage.removeItem(PREVIOUS_KEY);
  } catch {
    /* storage full / private mode: the link still opens, there is just no way back */
  }
}

/**
 * Going back: returns the kept design and keeps `current`, the design on
 * screen, in its place. Nothing is thrown away, so going back a second time
 * returns to where the user was. Null, and nothing changes, when no design is kept.
 */
export function swapPrevious(current: StudioState, storage: Store): StudioState | null {
  const previous = takePrevious(storage);
  if (!previous) return null;
  try {
    storage.setItem(PREVIOUS_KEY, JSON.stringify(current));
  } catch {
    /* storage full / private mode */
  }
  return previous;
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
