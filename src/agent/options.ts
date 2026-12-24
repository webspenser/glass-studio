import { GROUNDS, LIGHTS, SCENES } from '../looks';
import { starterPresets } from '../presets';
import { FORMATS } from '../state';
import { settingsGuide } from './settings';

/**
 * What a design request can choose from. Nothing here touches the page, so
 * the hosted server can import it as well as the render page.
 */

export interface Options {
  grounds: { id: string; label: string }[];
  lights: { id: string; label: string }[];
  scenes: { id: string; label: string }[];
  formats: { id: string; label: string; w: number; h: number }[];
  starters: string[];
  saved: string[];
  guide: string;
}

export function options(savedNames: string[]): Options {
  const labelled = (table: Record<string, { label: string }>) => Object.entries(table).map(([id, v]) => ({ id, label: v.label }));
  return {
    grounds: labelled(GROUNDS),
    lights: labelled(LIGHTS),
    scenes: Object.entries(SCENES).map(([id, label]) => ({ id, label })),
    formats: FORMATS.map((f) => ({ id: f.id, label: f.label, w: f.w, h: f.h })),
    starters: starterPresets().map((p) => p.name),
    saved: savedNames,
    guide: settingsGuide(),
  };
}
