import './style.css';
import { App, showError } from './app';
import { Panel } from './ui/panel';
import { loadLastSession, starterPresets } from './presets';
import { cloneState } from './state';

function boot(): void {
  // Restore the last session if there is one, else the first starter preset.
  const initial = loadLastSession() ?? cloneState(starterPresets()[0]);
  let app: App;
  try {
    app = new App(initial);
  } catch (e) {
    showError(`Could not start the renderer.\n${e instanceof Error ? e.message : e}\n\nThis app needs a browser with WebGL2.`);
    console.error(e);
    return;
  }
  app.selectedId = app.state.shapes[0]?.id ?? null;
  new Panel(app, document.getElementById('panel')!);
  if (!app.renderer.hdrSupported) {
    showError('Half-float render targets are unavailable: falling back to 8-bit (highlights will clip).');
  }
  // Expose for debugging / scripting from the console.
  (window as unknown as { studio: App }).studio = app;
}

boot();
