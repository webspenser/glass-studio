import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Config {
  /** Where rendered images and videos go when a call names no folder. */
  outputDir: string;
  /** The preset folder: one design per JSON file, as the site exports them. */
  presetDir: string;
  /** The site that links point at. Always ends with a slash. */
  siteUrl: string;
  /** The built app the server renders with. */
  distDir: string;
  /** The app's source, used only to notice when the build is out of date. */
  srcDir: string;
}

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function expandHome(path: string): string {
  return path === '~' || path.startsWith('~/') ? join(homedir(), path.slice(1)) : path;
}

export function config(env: Record<string, string | undefined> = process.env): Config {
  const site = env.GLASS_STUDIO_SITE_URL?.trim() || 'https://glass-studio.webspenser.workers.dev/';
  return {
    outputDir: expandHome(env.GLASS_STUDIO_OUTPUT_DIR?.trim() || '~/Pictures/Glass Studio'),
    presetDir: expandHome(env.GLASS_STUDIO_PRESET_DIR?.trim() || '~/Documents/Glass Studio/presets'),
    siteUrl: site.endsWith('/') ? site : site + '/',
    distDir: join(REPO, 'dist'),
    srcDir: join(REPO, 'src'),
  };
}
