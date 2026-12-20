import { GlassStudioApi, createApi } from './agent/api';
import { Renderer } from './renderer/Renderer';

/**
 * The render page: no panel, nothing on screen. The MCP server opens it in a
 * headless browser and calls window.glassStudio. It uses the same renderer
 * and export code as the site and keeps nothing in browser storage.
 */
declare global {
  interface Window {
    glassStudio?: GlassStudioApi;
    glassStudioError?: string;
  }
}

try {
  const renderer = new Renderer(document.getElementById('gl') as HTMLCanvasElement);
  window.glassStudio = createApi(renderer, __BUILD_ID__);
} catch (e) {
  window.glassStudioError = e instanceof Error ? e.message : String(e);
}
