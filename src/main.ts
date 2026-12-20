import './style.css';
import { App, showError } from './app';
import { Panel } from './ui/panel';
import { hasDesignLink, readDesignLink } from './link';
import { hasPrevious, markLinked, stashPrevious, swapPrevious } from './linkOpen';
import { loadLastSession, starterPresets } from './presets';
import { StudioState, cloneState } from './state';

/** Take the design out of the address bar, so a reload or a bookmark does not open it again. */
function clearHash(): void {
  history.replaceState(null, '', location.pathname + location.search);
}

/** Read the design in the address, if there is one. A link that cannot be read is reported and ignored. */
async function linkedDesign(): Promise<StudioState | null> {
  if (!hasDesignLink(location.hash)) return null;
  const hash = location.hash;
  clearHash();
  try {
    return await readDesignLink(hash);
  } catch (e) {
    showError(e instanceof Error ? e.message : String(e));
    return null;
  }
}

/**
 * Tell the user a link replaced their design. `back` is the label of the one
 * action, or null when there is nothing to go back to. The notice stays until
 * it is dismissed or replaced.
 */
function showNotice(message: string, back: string | null, onBack: () => void): void {
  const el = document.getElementById('notice')!;
  const action = el.querySelector<HTMLButtonElement>('.notice-action')!;
  el.querySelector('span')!.textContent = message;
  action.textContent = back ?? '';
  action.hidden = back === null;
  action.onclick = onBack;
  el.querySelector<HTMLButtonElement>('.notice-close')!.onclick = () => (el.hidden = true);
  el.hidden = false;
}

async function boot(): Promise<void> {
  const linked = await linkedDesign();
  const last = loadLastSession();
  // A design from a link opens instead of the last session, which is kept so it can be brought back.
  if (linked) stashPrevious(last, localStorage);
  // Otherwise restore the last session if there is one, else the first starter preset.
  const initial = linked ?? last ?? cloneState(starterPresets()[0]);
  let app: App;
  try {
    app = new App(initial);
  } catch (e) {
    showError(`Could not start the renderer.\n${e instanceof Error ? e.message : e}\n\nThis app needs a browser with WebGL2.`);
    console.error(e);
    return;
  }
  app.selectedId = app.state.shapes[0]?.id ?? null;
  const panel = new Panel(app, document.getElementById('panel')!);
  if (!app.renderer.hdrSupported) {
    showError('Half-float render targets are unavailable: falling back to 8-bit (highlights will clip).');
  }

  // Going back swaps the design on screen with the kept one, so it can be undone the same way
  // and never throws away edits made since the link opened.
  const swap = (): boolean => {
    const previous = swapPrevious(app.snapshot(), localStorage);
    if (previous) panel.loadDesign(previous);
    return previous !== null;
  };
  const noticeLinked = (): void =>
    showNotice('Opened a design from a link.', hasPrevious(localStorage) ? 'Go back to my previous design' : null, () => {
      if (swap()) showNotice('Back to your previous design.', 'Return to the linked design', () => swap() && noticeLinked());
    });
  if (linked) {
    markLinked(app.snapshot(), localStorage);
    noticeLinked();
  }

  // A link pasted into a tab that is already open changes the hash without a reload.
  window.addEventListener('hashchange', async () => {
    const next = await linkedDesign();
    if (!next) return;
    stashPrevious(app.snapshot(), localStorage);
    panel.loadDesign(next);
    markLinked(app.snapshot(), localStorage);
    noticeLinked();
  });

  // Expose for debugging / scripting from the console.
  (window as unknown as { studio: App }).studio = app;
}

void boot();
