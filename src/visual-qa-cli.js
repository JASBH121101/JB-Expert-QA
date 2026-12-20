#!/usr/bin/env node
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createVisualQaEngineAdapter } from "./engine-registry/adapters/visual-qa.js";

const USAGE = [
  "Usage: jb-qa-visual https://public-site.example/ [options]",
  "",
  "Options:",
  "  --profile=quick|standard|full       Default: full",
  "  --themes=light,dark                 Default: light,dark for full; light otherwise",
  "  --timeout=1000..30000               Per-navigation timeout in milliseconds",
  "  --baseline-dir=ABSOLUTE_PATH        Read-only candidate/approved PNG baseline directory",
  "  --baseline-approval=JSON_PATH       Approval manifest for that baseline",
  "  --capture-dir=ABSOLUTE_PATH         New directory for reviewable PNG candidates",
  "  --design-profile=JSON_PATH          Approved or provisional design-profile JSON",
  "  --design-review=JSON_PATH           Target-specific human review JSON",
  "  --output=JSON_PATH                  Write the machine-readable report",
  "  --no-interactions                   Skip interaction exploration (Experience stays PENDING)",
  "  --no-axe                            Skip axe scanning (Experience stays PENDING)",
  "  --require-pass                      Exit 2 when any certification level is PENDING",
  "  --help"
].join("\n");

const FLAG_NAMES = new Set([
  "profile", "themes", "timeout", "baseline-dir", "baseline-approval", "capture-dir",
  "design-profile", "design-review", "output"
]);
const SWITCH_NAMES = new Set(["no-interactions", "no-axe", "require-pass", "help"]);

function optionValue(raw, name) {
  const prefix = "--" + name + "=";
  if (!raw.startsWith(prefix)) return null;
  const value = raw.slice(prefix.length).trim();
  if (!value) throw new Error("--" + name + " requires a non-empty value");
  return value;
}

export function parseVisualQaCliArgs(argv) {
  if (!Array.isArray(argv) || argv.length === 0) {
    throw new Error(USAGE);
  }
  if (argv.length === 1 && argv[0] === "--help") {
    return Object.freeze({ help: true });
  }
  const url = argv[0];
  if (typeof url !== "string" || !url.trim() || url.startsWith("--")) {
    throw new Error(USAGE);
  }
  const options = Object.create(null);
  const switches = new Set();
  for (const raw of argv.slice(1)) {
    if (typeof raw !== "string" || !raw.startsWith("--")) {
      throw new Error("Unexpected positional argument. " + USAGE);
    }
    const separator = raw.indexOf("=");
    const name = separator === -1 ? raw.slice(2) : raw.slice(2, separator);
    if (SWITCH_NAMES.has(name)) {
      if (separator !== -1) throw new Error("--" + name + " does not accept a value");
      if (switches.has(name)) throw new Error("--" + name + " may only be supplied once");
      switches.add(name);
      continue;
    }
    if (!FLAG_NAMES.has(name)) throw new Error("Unsupported option: --" + name);
    if (Object.hasOwn(options, name)) throw new Error("--" + name + " may only be supplied once");
    const value = optionValue(raw, name);
    if (value === null) throw new Error("--" + name + " requires =VALUE");
    options[name] = value;
  }

  if (switches.has("help")) return Object.freeze({ help: true });
  const profile = options.profile ?? "full";
  if (!["quick", "standard", "full"].includes(profile)) {
    throw new Error("--profile must be quick, standard or full");
  }
  const defaultThemes = profile === "full" ? ["light", "dark"] : ["light"];
  const themes = options.themes
    ? options.themes.split(",").map((item) => item.trim()).filter(Boolean)
    : defaultThemes;
  if (themes.length < 1 || themes.length > 2 ||
      themes.some((theme) => !["light", "dark"].includes(theme)) ||
      new Set(themes).size !== themes.length) {
    throw new Error("--themes must contain light, dark or both without duplicates");
  }
  if (profile !== "full" && themes.length > 1) {
    throw new Error("Light/dark two-theme certification requires --profile=full");
  }
  const timeout = options.timeout === undefined ? 30000 : Number(options.timeout);
  if (!Number.isSafeInteger(timeout) || timeout < 1000 || timeout > 30000) {
    throw new Error("--timeout must be an integer between 1000 and 30000");
  }

  const pathOption = (name) => options[name] === undefined ? null : resolve(options[name]);
  const baselineDir = pathOption("baseline-dir");
  const captureDir = pathOption("capture-dir");
  if (baselineDir && captureDir && baselineDir === captureDir) {
    throw new Error("--capture-dir must be separate from the approved --baseline-dir");
  }
  return Object.freeze({
    help: false,
    url: url.trim(),
    profile,
    themes: Object.freeze(themes),
    timeout,
    baselineDir,
    baselineApprovalPath: pathOption("baseline-approval"),
    captureDir,
    designProfilePath: pathOption("design-profile"),
    designReviewPath: pathOption("design-review"),
    outputPath: pathOption("output"),
    interactionExploration: !switches.has("no-interactions"),
    runAxe: !switches.has("no-axe"),
    requirePass: switches.has("require-pass")
  });
}

async function readJsonObject(path, wrapperKey, label) {
  if (!path) return null;
  let value;
  try {
    value = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    throw new Error(label + " could not be read as JSON: " +
      (error instanceof Error ? error.message : String(error)));
  }
  if (value && typeof value === "object" && !Array.isArray(value) &&
      Object.hasOwn(value, wrapperKey)) {
    value = value[wrapperKey];
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(label + " must contain a JSON object");
  }
  return value;
}

export async function runVisualQaCli(argv = process.argv.slice(2), dependencies = {}) {
  const parsed = parseVisualQaCliArgs(argv);
  if (parsed.help) {
    return Object.freeze({ exitCode: 0, stdout: USAGE, report: null });
  }
  const adapterFactory = dependencies.adapterFactory ?? createVisualQaEngineAdapter;
  if (typeof adapterFactory !== "function") {
    throw new TypeError("adapterFactory must be a function");
  }
  const baselineApproval = await readJsonObject(
    parsed.baselineApprovalPath, "baselineApproval", "baseline approval manifest"
  );
  const designProfile = await readJsonObject(
    parsed.designProfilePath, "designProfile", "design profile"
  );
  const designReview = await readJsonObject(
    parsed.designReviewPath, "designReview", "design review"
  );
  const command = {
    url: parsed.url,
    profile: parsed.profile,
    themes: parsed.themes,
    timeout: parsed.timeout,
    baselineDir: parsed.baselineDir,
    baselineApproval,
    captureDir: parsed.captureDir,
    designProfile,
    designReview,
    interactionExploration: parsed.interactionExploration,
    runAxe: parsed.runAxe,
    updateBaselines: false
  };
  const adapter = adapterFactory();
  if (!adapter || typeof adapter.run !== "function") {
    throw new TypeError("Visual QA adapter must expose run()");
  }
  const report = await adapter.run(command);
  const status = report.visualCertification?.status ?? "PENDING";
  const output = {
    schema: "jb.visual-qa-cli-report/v1",
    generatedAt: new Date().toISOString(),
    executionProfile: parsed.profile,
    themes: parsed.themes,
    baselinePolicy: "READ_ONLY_NO_WRITES",
    baselineApproval: report.baselineApproval ?? null,
    screenshotEvidence: report.screenshotEvidence ?? { status: "not-requested", retainedCount: 0 },
    visualCertification: report.visualCertification ?? null,
    designIntelligence: report.designIntelligence ?? null,
    summary: report.summary ?? null,
    matrix: report.matrix ?? null,
    viewports: report.viewports ?? [],
    findings: report.findings ?? []
  };
  if (parsed.outputPath) {
    await mkdir(dirname(parsed.outputPath), { recursive: true });
    await writeFile(parsed.outputPath, JSON.stringify(output, null, 2) + "\n", "utf8");
  }
  const certified = output.visualCertification?.certifiedLevels ?? 0;
  const total = output.visualCertification?.levels?.length ?? 5;
  const lines = [
    "JB Expert QA — Visual QA",
    "Profile: " + parsed.profile,
    "Themes: " + parsed.themes.join(", "),
    "Certification: " + status,
    "Levels PASS: " + certified + "/" + total,
    "Screenshot candidates retained: " + output.screenshotEvidence.retainedCount,
    ...(parsed.outputPath ? ["Report: " + parsed.outputPath] : [])
  ];
  const exitCode = status === "FAIL" ? 1 : parsed.requirePass && status !== "PASS" ? 2 : 0;
  return Object.freeze({ exitCode, stdout: lines.join("\n"), report: output });
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath && fileURLToPath(import.meta.url) === invokedPath) {
  runVisualQaCli().then((result) => {
    console.log(result.stdout);
    process.exitCode = result.exitCode;
  }).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
