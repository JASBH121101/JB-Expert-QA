export const FAST_VIEWPORTS = Object.freeze([
  Object.freeze({ name: "desktop", width: 1365, height: 900 })
]);

export const QUICK_VIEWPORTS = Object.freeze([
  Object.freeze({ name: "mobile", width: 390, height: 844 }),
  Object.freeze({ name: "desktop", width: 1365, height: 900 })
]);

const PROFILES = Object.freeze({
  fast: Object.freeze({ name: "fast", viewportMode: "fast", themes: Object.freeze(["light"]), interactionExploration: false, runAxe: false, networkIdleTimeoutMs: 1200, viewports: FAST_VIEWPORTS }),
  quick: Object.freeze({ name: "quick", viewportMode: "quick", themes: Object.freeze(["light"]), interactionExploration: false, viewports: QUICK_VIEWPORTS }),
  standard: Object.freeze({ name: "standard", viewportMode: "default", themes: Object.freeze(["light"]), interactionExploration: false, viewports: null }),
  full: Object.freeze({ name: "full", viewportMode: "full", themes: Object.freeze(["light", "dark"]), interactionExploration: true, viewports: null })
});

export function resolveVisualAuditProfile(name) {
  const profile = PROFILES[name];
  if (!profile) throw new TypeError("--profile must be fast, quick, standard or full");
  return profile;
}
