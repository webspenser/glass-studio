/**
 * How the server starts Chrome. These options passed the capability check in
 * scripts/check-chrome.ts on this machine: hardware WebGL2, half-float render
 * targets and H.264 encoding. Change them only together with that check.
 */
export const CHROME_LAUNCH = {
  channel: 'chrome',
  headless: true,
  args: [] as string[],
};
