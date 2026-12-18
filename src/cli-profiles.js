export const QUICK_VIEWPORTS = Object.freeze([
  Object.freeze({ name: "mobile", width: 390, height: 844 }),
  Object.freeze({ name: "desktop", width: 1365, height: 900 })
]);

const PROFILES = Object.freeze({
  quick: Object.freeze({ name: "quick", viewportMode: "quick", themes: Object.freeze(["light"]), interactionExploration: false, viewports: QUICK_VIEWPORTS }),
  standard: Object.freeze({ name: "standard", viewportMode: "default", themes: Object.freeze(["light"]), interactionExploration: false, viewports: null }),
  full: Object.freeze({ name: "full", viewportMode: "full", themes: Object.freeze(["light", "dark"]), interactionExploration: true, viewports: null })
});

export function resolveVisualAuditProfile(name) {
  const profile = PROFILES[name];
  if (!profile) throw new TypeError("--profile must be quick, standard or full");
  return profile;
}
