import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changeImpactRules, normalizeChangedPath } from "../src/specialists/change-impact-rules.js";
import { auditProject } from "../src/adapters/filesystem/audit-project.js";

const evaluate = changeImpactRules[0].evaluate;
const file = (path, content, extension = ".js") => ({ path, content, extension });

test("selects direct and transitive dependents and connected regression tests", () => {
  const result = evaluate({
    changedFiles: ["src/shared.js"],
    projectFiles: [
      file("src/shared.js", "export const shared = true;"),
      file("src/domain.js", 'import { shared } from "./shared.js"; export const domain = shared;'),
      file("src/app.js", 'import { domain } from "./domain.js"; export const app = domain;'),
      file("src/isolated.js", "export const isolated = true;"),
      file("tests/unit/app.test.js", 'import { app } from "../../src/app.js";'),
      file("tests/domain.spec.js", 'import { shared } from "../src/shared.js";')
    ]
  });

  assert.equal(result.length, 1);
  const summary = result[0].evidence.summary;
  assert.equal(summary.status, "complete");
  assert.deepEqual(summary.matchedChangedFiles, ["src/shared.js"]);
  assert.equal(summary.impactedModuleCount, 5);
  assert.equal(summary.directDependentCount, 2);
  assert.equal(summary.transitiveDependentCount, 2);
  assert.deepEqual(summary.recommendedTests, ["tests/domain.spec.js", "tests/unit/app.test.js"]);
  assert.equal(summary.execution, "recommendation-only");
  assert.equal(result[0].metadata.execution, "recommendation-only");
  assert.equal(result[0].severity, "info");
});

test("resolves extensionless, directory-index, re-export and literal CommonJS dependencies", () => {
  const result = evaluate({
    changedFiles: ["src/library.js"],
    projectFiles: [
      file("src/library.js", "export const ready = true;"),
      file("src/facade.js", 'export { ready } from "./library";'),
      file("src/index.js", 'module.exports = require("./facade");'),
      file("src/nested/index.mjs", 'import "../library.js";'),
      file("tests/smoke.test.js", 'import "../src/index.js";')
    ]
  });
  const summary = result[0].evidence.summary;
  assert.equal(summary.status, "complete");
  assert.deepEqual(summary.recommendedTests, ["tests/smoke.test.js"]);
  assert.ok(summary.impactedModules.includes("src/facade.js"));
  assert.ok(summary.impactedModules.includes("src/index.js"));
});

test("cycles do not loop and external package imports do not create false dependencies", () => {
  const result = evaluate({
    changedFiles: ["src/a.js"],
    projectFiles: [
      file("src/a.js", 'import "./b.js"; import "external-package";'),
      file("src/b.js", 'import "./a.js";'),
      file("tests/a.test.js", 'import "../src/b.js";')
    ],
    packageManifests: [{
      path: "package.json",
      data: { name: "fixture", dependencies: { "external-package": "1.0.0" } }
    }]
  });
  const summary = result[0].evidence.summary;
  assert.equal(summary.status, "complete");
  assert.equal(summary.impactedModuleCount, 3);
  assert.deepEqual(summary.recommendedTests, ["tests/a.test.js"]);
});

test("marks dynamic imports, unsupported modules, parse failures and unresolved changes as partial", () => {
  const result = evaluate({
    changedFiles: ["src/main.js", "src/deleted.js"],
    projectFiles: [
      file("src/main.js", 'const target = "./" + name; import(target); import("./literal.js");'),
      file("src/literal.js", "export const ok = true;"),
      file("src/broken.js", "import { value } from ;"),
      file("src/component.vue", '<script>import View from "./view.vue"; export default View;</script>', ".vue"),
      file("src/view.vue", "<template><div /></template>", ".vue"),
      file("tests/view.test.js", 'import View from "../src/component.vue";')
    ],
    projectScan: { summary: { truncated: false, oversizedFiles: 0, unreadableFiles: 0 } }
  });
  const summary = result[0].evidence.summary;
  assert.equal(summary.status, "partial");
  assert.deepEqual(summary.unresolvedChangedFiles, ["src/deleted.js"]);
  assert.ok(summary.dynamicImportBoundaries >= 1);
  assert.ok(summary.parseSkippedFiles.includes("src/broken.js"));
  assert.ok(summary.unsupportedSourceFiles.includes("src/component.vue"));
  assert.ok(summary.unsupportedImportEdges.some((edge) => edge.target === "src/component.vue"));
  assert.ok(summary.coverageGaps.length >= 4);
  assert.equal(summary.execution, "recommendation-only");
});


test("uses known JavaScript importers of unsupported Vue components but marks selection partial", () => {
  const result = evaluate({
    changedFiles: ["src/component.vue"],
    projectFiles: [
      file("src/component.vue", "<template><div /></template>", ".vue"),
      file("src/adapter.js", 'import Component from "./component.vue"; export default Component;'),
      file("tests/component.test.js", 'import Adapter from "../src/adapter.js";')
    ]
  });
  const summary = result[0].evidence.summary;
  assert.equal(summary.status, "partial");
  assert.ok(summary.impactedModules.includes("src/adapter.js"));
  assert.deepEqual(summary.recommendedTests, ["tests/component.test.js"]);
  assert.ok(summary.unsupportedImportEdges.some((edge) => edge.target === "src/component.vue"));
});


test("marks relative imports outside the project root as incomplete coverage", () => {
  const result = evaluate({
    changedFiles: ["src/app.js"],
    projectFiles: [
      file("src/app.js", 'import "../../shared/common.js";'),
      file("tests/app.test.js", 'import "../src/app.js";')
    ]
  });
  const summary = result[0].evidence.summary;
  assert.equal(summary.status, "partial");
  assert.ok(summary.outsideProjectReferences.some((edge) => edge.specifier === "../../shared/common.js"));
  assert.ok(summary.recommendedTests.includes("tests/app.test.js"));
});


test("marks changed assets/configuration files as partial while retaining known importers", () => {
  const result = evaluate({
    changedFiles: ["src/theme.css"],
    projectFiles: [
      file("src/theme.css", ".panel { color: red; }", ".css"),
      file("src/app.js", 'import "./theme.css"; export const app = true;'),
      file("tests/app.test.js", 'import "../src/app.js";')
    ]
  });
  const summary = result[0].evidence.summary;
  assert.equal(summary.status, "partial");
  assert.deepEqual(summary.nonModuleChangedFiles, ["src/theme.css"]);
  assert.ok(summary.impactedModules.includes("src/app.js"));
  assert.deepEqual(summary.recommendedTests, ["tests/app.test.js"]);
  assert.ok(summary.coverageGaps.some((gap) => gap.includes("not supported source modules")));
});

test("reports common source alias imports as unresolved graph boundaries", () => {
  const result = evaluate({
    changedFiles: ["src/shared.js"],
    projectFiles: [
      file("src/shared.js", "export const shared = true;"),
      file("src/app.js", 'import { shared } from "@/shared.js";'),
      file("tests/app.test.js", 'import "../src/app.js";')
    ]
  });
  const summary = result[0].evidence.summary;
  assert.equal(summary.status, "partial");
  assert.ok(summary.nonRelativeAliasReferences.some((reference) => reference.specifier === "@/shared.js"));
  assert.ok(summary.coverageGaps.some((gap) => gap.includes("aliases")));
});


test("resolves query/hash modules and TypeScript import types without runtime-boundary false positives", () => {
  const result = evaluate({
    changedFiles: ["src/target.ts"],
    projectFiles: [
      file("src/target.ts", "export type Target = string; export const target = true;", ".ts"),
      file("src/query-consumer.js", 'import target from "./target.js?raw#preview";'),
      file("src/resolve-consumer.cjs", 'const target = require.resolve("./target.js?worker");', ".cjs"),
      file("src/url-consumer.js", 'const target = new URL("./target.js?worker", import.meta.url);'),
      file("src/type-consumer.ts", 'export type Consumer = import("./target.js").Target;', ".ts"),
      file("tests/target.test.js", 'import "../src/query-consumer.js";')
    ]
  });
  const summary = result[0].evidence.summary;
  assert.equal(summary.status, "complete", JSON.stringify(summary.coverageGaps));
  assert.equal(summary.dynamicImportBoundaries, 0,
    "TypeScript import types must not be counted as runtime dynamic imports");
  assert.ok(summary.impactedModules.includes("src/type-consumer.ts"),
    "the TypeScript import type source must be added to the dependency graph");
  for (const expected of [
    "src/query-consumer.js",
    "src/resolve-consumer.cjs",
    "src/url-consumer.js",
    "src/type-consumer.ts",
    "tests/target.test.js"
  ]) assert.ok(summary.impactedModules.includes(expected), expected + " must be connected");
  assert.equal(summary.parseSkippedFiles.length, 0);
});

test("bounds impact diagnostic samples and reports exact omitted counts", () => {
  const brokenImports = Array.from({ length: 101 }, (_, index) =>
    file("src/consumer-" + index + ".js", 'import missing from "./missing-' + index + '.js";')
  );
  const result = evaluate({
    changedFiles: ["src/root.js"],
    projectFiles: [
      file("src/root.js", "export const root = true;"),
      ...brokenImports
    ]
  });
  const summary = result[0].evidence.summary;
  assert.equal(summary.status, "partial");
  assert.equal(summary.detailLimit, 100);
  assert.equal(summary.detailCounts.unresolvedRelativeImports, 101);
  assert.equal(summary.unresolvedRelativeImports.length, 100);
  assert.equal(summary.unresolvedRelativeImportsTruncated, true);
  assert.equal(summary.detailTruncation.unresolvedRelativeImports, true);
  assert.ok(summary.coverageGaps.some((gap) => gap.includes("diagnostic detail lists exceed")));
});

test("marks bundler glob expansion and unrecognised custom aliases as partial", () => {
  const result = evaluate({
    changedFiles: ["src/target.ts"],
    projectFiles: [
      file("src/target.ts", "export const target = true;"),
      file("src/glob-consumer.js", 'const pages = import.meta.glob("./pages/*.js");'),
      file("src/alias-consumer.js", 'import Panel from "@components/Panel"; export default Panel;'),
      file("src/virtual-consumer.js", 'import template from "virtual:generated";'),
      file("tests/alias.test.js", 'import "../src/alias-consumer.js";')
    ],
    packageManifests: [{
      path: "package.json",
      data: { name: "fixture", dependencies: { react: "19.0.0" } }
    }]
  });
  const summary = result[0].evidence.summary;
  assert.equal(summary.status, "partial");
  assert.ok(summary.dynamicImportBoundaries >= 1);
  assert.ok(summary.nonRelativeAliasReferences.some((item) =>
    item.specifier === "@components/Panel"
  ));
  assert.ok(summary.nonRelativeAliasReferences.some((item) =>
    item.specifier === "virtual:generated"
  ));
  assert.ok(summary.coverageGaps.some((gap) => gap.includes("non-relative import specifiers")));
});

test("marks explicit imports to unscanned asset formats as incomplete coverage", () => {
  const result = evaluate({
    changedFiles: ["src/app.js"],
    projectFiles: [
      file("src/app.js", [
        'import logo from "./logo.png";',
        'import styles from "./styles.css";',
        'import settings from "./settings.json";',
        "export const app = true;"
      ].join("\n")),
      file("src/styles.css", ".app { display: block; }", ".css"),
      file("src/settings.json", '{"enabled":true}', ".json"),
      file("tests/app.test.js", 'import "../src/app.js";')
    ]
  });
  const summary = result[0].evidence.summary;
  assert.equal(summary.status, "partial");
  for (const target of ["src/logo.png", "src/styles.css", "src/settings.json"]) {
    assert.ok(summary.unsupportedImportEdges.some((edge) => edge.target === target), target);
  }
  assert.deepEqual(summary.recommendedTests, ["tests/app.test.js"]);
  assert.ok(summary.coverageGaps.some((gap) => gap.includes("asset formats")));
});

test("marks self-package and workspace-package imports as unresolved local boundaries", () => {
  const result = evaluate({
    changedFiles: ["packages/app/src/main.js"],
    projectFiles: [
      file("packages/app/src/main.js", [
        'import root from "fixture-root";',
        'import Ui from "@fixture/ui";',
        'import React from "react";',
        "export default [root, Ui, React];"
      ].join("\n")),
      file("tests/app.test.js", 'import "../packages/app/src/main.js";')
    ],
    packageManifests: [
      {
        path: "package.json",
        data: {
          name: "fixture-root",
          workspaces: ["packages/*"],
          dependencies: { "@fixture/ui": "workspace:*", react: "19.0.0" }
        }
      },
      { path: "packages/ui/package.json", data: { name: "@fixture/ui" } }
    ]
  });
  const summary = result[0].evidence.summary;
  assert.equal(summary.status, "partial");
  assert.ok(summary.nonRelativeAliasReferences.some((item) => item.specifier === "fixture-root"));
  assert.ok(summary.nonRelativeAliasReferences.some((item) => item.specifier === "@fixture/ui"));
  assert.equal(summary.nonRelativeAliasReferences.some((item) => item.specifier === "react"), false);
  assert.deepEqual(summary.recommendedTests, ["tests/app.test.js"]);
});

test("marks impact reports partial when the 100-path display limit truncates dependents", () => {
  const dependents = Array.from({ length: 101 }, (_, index) =>
    file("src/dependent-" + index + ".js", 'import "../src/shared.js";')
  );
  const result = evaluate({
    changedFiles: ["src/shared.js"],
    projectFiles: [
      file("src/shared.js", "export const shared = true;"),
      ...dependents
    ]
  });
  const summary = result[0].evidence.summary;
  assert.equal(summary.impactedModuleCount, 102);
  assert.equal(summary.impactedModulesTruncated, true);
  assert.equal(summary.status, "partial");
  assert.ok(summary.coverageGaps.some((gap) => gap.includes("100-path report limit")));
});

test("does not analyze when no changed paths are supplied", () => {
  assert.deepEqual(evaluate({ projectFiles: [file("src/index.js", "export const ok = true;")] }), []);
});

test("normalizes safe relative paths and rejects traversal or absolute paths", () => {
  assert.equal(normalizeChangedPath("./src\\app.js"), "src/app.js");
  assert.throws(() => normalizeChangedPath("../../outside.js"), /inside the project root/);
  assert.throws(() => normalizeChangedPath("/tmp/outside.js"), /inside the project root/);
  assert.throws(() => normalizeChangedPath("C:/outside.js"), /inside the project root/);
  assert.throws(() => normalizeChangedPath(" "), /non-empty relative path/);
});

test("project audit exposes change impact while keeping recommendations advisory", async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-change-impact-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await mkdir(join(root, "tests"), { recursive: true });
    await writeFile(join(root, "package.json"), JSON.stringify({ name: "change-impact-fixture" }));
    await writeFile(join(root, "src", "store.js"), "export const store = true;\n");
    await writeFile(join(root, "src", "app.js"), 'import { store } from "./store.js"; export const app = store;\n');
    await writeFile(join(root, "tests", "app.test.js"), 'import { app } from "../src/app.js";\n');

    const report = await auditProject(root, { changedFiles: ["src/store.js"] });
    assert.equal(report.analysisScope.changeImpact.status, "complete");
    assert.deepEqual(report.analysisScope.changeImpact.recommendedTests, ["tests/app.test.js"]);
    assert.equal(report.analysisScope.changeImpact.execution, "recommendation-only");
    assert.ok(report.diagnostics.some((item) =>
      item.ruleId === "code-quality.change-impact" &&
      item.severity === "info" &&
      item.metadata.execution === "recommendation-only"
    ));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test("bare package imports do not become false local dependencies", () => {
  const result = evaluate({
    changedFiles: ["src/local.js"],
    projectFiles: [
      file("src/local.js", "export const local = true;"),
      file("src/external-consumer.js", 'import { value } from "shared-package"; export { value };'),
      file("src/unrelated.js", "export const unrelated = true;"),
      file("tests/unrelated.test.js", 'import { unrelated } from "../src/unrelated.js";')
    ],
    packageManifests: [{
      path: "package.json",
      data: { name: "fixture", dependencies: { "shared-package": "1.0.0" } }
    }]
  });
  const summary = result[0].evidence.summary;
  assert.equal(summary.status, "complete");
  assert.deepEqual(summary.impactedModules, ["src/local.js"]);
  assert.deepEqual(summary.recommendedTests, []);
  assert.equal(summary.impactedModuleCount, 1);
});

test("traverses mixed TypeScript, TSX React modules and TypeScript regression tests", () => {
  const result = evaluate({
    changedFiles: ["src/types.ts"],
    projectFiles: [
      file("src/types.ts", "export type WidgetProps = { title: string; enabled: boolean };", ".ts"),
      file("src/Widget.tsx", [
        'import type { WidgetProps } from "./types.js";',
        "export function Widget(props: WidgetProps) {",
        "  return props.enabled ? <h1>{props.title}</h1> : <h1>Disabled</h1>;",
        "}"
      ].join("\n"), ".tsx"),
      file("src/Page.tsx", [
        'import { Widget } from "./Widget.js";',
        "export function Page() { return <Widget title='Catalog' enabled />; }"
      ].join("\n"), ".tsx"),
      file("tests/widget.test.tsx", 'import { Page } from "../src/Page.js"; test("page", () => Page());', ".tsx")
    ]
  });
  const summary = result[0].evidence.summary;
  assert.equal(summary.status, "complete");
  assert.equal(summary.matchedChangedFiles[0], "src/types.ts");
  assert.ok(summary.impactedModules.includes("src/Widget.tsx"));
  assert.ok(summary.impactedModules.includes("src/Page.tsx"));
  assert.deepEqual(summary.recommendedTests, ["tests/widget.test.tsx"]);
  assert.equal(summary.unresolvedRelativeImports.length, 0);
  assert.equal(summary.unsupportedSourceFiles.length, 0);
});
test("traverses TypeScript import-equals CommonJS edges", () => {
  const result = evaluate({
    changedFiles: ["src/core.cjs"],
    projectFiles: [
      file("src/core.cjs", "module.exports = { ready: true };", ".cjs"),
      file("src/legacy.cts", [
        'import core = require("./core.cjs");',
        "export = core;"
      ].join("\n"), ".cts"),
      file("tests/legacy.test.ts", [
        'import legacy = require("../src/legacy.cts");',
        "export const result = legacy.ready;"
      ].join("\n"), ".ts")
    ]
  });
  const summary = result[0].evidence.summary;
  assert.equal(summary.status, "complete");
  assert.ok(summary.impactedModules.includes("src/legacy.cts"));
  assert.deepEqual(summary.recommendedTests, ["tests/legacy.test.ts"]);
  assert.equal(summary.dynamicImportBoundaries, 0);
});
test("parses React JSX kept in a JavaScript file and includes its dependent test", () => {
  const result = evaluate({
    changedFiles: ["src/Widget.tsx"],
    projectFiles: [
      file("src/types.ts", "export type Props = { title: string };", ".ts"),
      file("src/Widget.tsx", [
        'import type { Props } from "./types.js";',
        "export function Widget(props: Props) { return <h1>{props.title}</h1>; }"
      ].join("\n"), ".tsx"),
      file("src/LegacyPage.js", [
        'import { Widget } from "./Widget.js";',
        "export function LegacyPage() { return <Widget title='Legacy' />; }"
      ].join("\n")),
      file("tests/legacy-page.test.js", 'import { LegacyPage } from "../src/LegacyPage.js";')
    ]
  });
  const summary = result[0].evidence.summary;
  assert.equal(summary.status, "complete");
  assert.ok(summary.impactedModules.includes("src/LegacyPage.js"));
  assert.deepEqual(summary.recommendedTests, ["tests/legacy-page.test.js"]);
  assert.equal(summary.parseSkippedFiles.length, 0);
});
