import { basename, resolve } from "node:path";
import { ExpertQAEngine } from "../../core/engine.js";
import { calculateScore } from "../../core/scoring.js";
import { validateEngineConfig } from "../../core/config.js";
import { RuleRegistry } from "../../core/rule-registry.js";
import { ENGINE_VERSION } from "../../core/version.js";
import projectConfig from "../../../config/project-audit.config.json" with { type: "json" };
import { scanProject } from "./scan-project.js";
import { scanNpmAdvisories } from "../advisories/osv.js";
import { projectRules } from "../../specialists/project-rules.js";
import { deadCodeRules } from "../../specialists/dead-code-rules.js";
import { changeImpactRules, normalizeChangedPath } from "../../specialists/change-impact-rules.js";
import { auditLanguageFiles } from "./audit-language.js";
import { languageRules } from "../../specialists/language/index.js";

export async function auditProject(rootPath, { config = projectConfig, scanOptions = {}, changedFiles = [] } = {}) {
  if (!Array.isArray(changedFiles)) throw new TypeError("changedFiles must be an array of relative project paths");
  const normalizedChangedFiles = [...new Set(changedFiles.map(normalizeChangedPath))];
  if (typeof rootPath !== "string" || !rootPath.trim()) throw new TypeError("A project directory path is required");
  const root = resolve(rootPath);
  const configWithSpecialistDefaults = config && typeof config === "object" && !Array.isArray(config)
    ? {
        ...config,
        weights: { ...projectConfig.weights, ...(config.weights ?? {}) }
      }
    : config;
  const validatedConfig = validateEngineConfig(configWithSpecialistDefaults);
  const effectiveScanOptions = { ...validatedConfig.scan, ...scanOptions };
  const scan = await scanProject(root, effectiveScanOptions);
  const dependencyAdvisories = await scanNpmAdvisories(scan, validatedConfig.advisories);
  const registry = new RuleRegistry();
  for (const rule of projectRules) registry.register(rule);
  for (const rule of deadCodeRules) registry.register(rule);
  if (normalizedChangedFiles.length) {
    for (const rule of changeImpactRules) registry.register(rule);
  }
  for (const rule of languageRules) registry.register(rule);
  const languageAudit = await auditLanguageFiles(root);

  const incompleteReasons = [];
  if (scan.summary.truncated) incompleteReasons.push("file-count or directory-depth limit reached");
  if (scan.summary.oversizedFiles > 0) incompleteReasons.push(scan.summary.oversizedFiles + " oversized file(s) skipped");
  if (scan.summary.unreadableFiles > 0) incompleteReasons.push(scan.summary.unreadableFiles + " unreadable file(s) skipped");
  if (scan.summary.skippedSymlinks > 0) incompleteReasons.push(scan.summary.skippedSymlinks + " symbolic link(s) not followed");
  const scanComplete = incompleteReasons.length === 0;

  const context = {
    projectFiles: scan.files,
    packageManifests: scan.manifests,
    projectScan: scan,
    thresholds: validatedConfig.thresholds,
    fileSizeBaseline: validatedConfig.fileSizeBaseline,
    dependencyAdvisoryScan: dependencyAdvisories,
    languageAudit,
    changedFiles: normalizedChangedFiles
  };
  const report = await new ExpertQAEngine({ registry, config: validatedConfig }).audit(context);
  const hasSourceFiles = scan.files.some((file) => [
    ".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts", ".vue", ".svelte",
    ".html", ".htm", ".css", ".scss", ".sass", ".less", ".sql", ".prisma",
    ".sh", ".ps1", ".py", ".rb", ".php", ".java", ".kt", ".go", ".rs",
    ".cs", ".graphql", ".gql"
  ].includes(file.extension));
  const scoring = hasSourceFiles ? report.scoring : Object.freeze({
    ...report.scoring,
    passed: false,
    blockedByCoverage: true
  });
  const baselineDebtFindings = report.diagnostics.filter((item) =>
    item.metadata?.baselineDebt === true && item.ruleId === "code-quality.file-size"
  );
  const absoluteScoring = baselineDebtFindings.length
    ? calculateScore(
      report.diagnostics.map((item) => item.metadata?.baselineDebt === true
        ? { ...item, severity: item.metadata.originalSeverity || "medium" }
        : item),
      {
        weights: validatedConfig.weights,
        severityPenalties: validatedConfig.severityPenalties,
        minimumScore: validatedConfig.thresholds.minimumScore,
        failOnCritical: validatedConfig.thresholds.failOnCritical,
        executionErrors: report.scoring.blockedByExecutionErrors ? 1 : 0,
        includedSpecialists: report.scoring.assessedSpecialists
      }
    )
    : report.scoring;
  const absoluteHealthScoring = hasSourceFiles ? absoluteScoring : Object.freeze({
    ...absoluteScoring,
    passed: false,
    blockedByCoverage: true
  });
  const baselineAssessment = Object.freeze({
    mode: Object.keys(validatedConfig.fileSizeBaseline ?? {}).length
      ? "main-branch-file-size-baseline"
      : "absolute",
    lineThreshold: validatedConfig.thresholds.maxFileLines ?? 800,
    baselineFiles: Object.keys(validatedConfig.fileSizeBaseline ?? {}).length,
    acceptedDebtFiles: baselineDebtFindings.length,
    acceptedDebt: Object.freeze(baselineDebtFindings.map((item) => Object.freeze({
      path: item.evidence?.path || item.location,
      lineCount: item.metadata.lineCount,
      baselineLineCount: item.metadata.baselineLineCount
    })))
  });

  const deadCodeRuleIds = new Set([
    "code-quality.possibly-unused-exports",
    "code-quality.possibly-unused-bindings",
    "code-quality.possibly-unused-css-selectors",
    "code-quality.possibly-unused-declarations",
    "code-quality.unresolved-relative-imports",
    "code-quality.circular-dependencies"
  ]);
  const deadCodeWarnings = report.diagnostics.filter((item) =>
    deadCodeRuleIds.has(item.ruleId) && item.metadata?.confidence === "coverage-warning"
  );
  const possibleUnusedExports = report.diagnostics.filter((item) =>
    item.ruleId === "code-quality.possibly-unused-exports" &&
    item.id.startsWith("CODE-DEAD-EXPORT-") &&
    !deadCodeWarnings.includes(item)
  );
  const codeMetricsSummaryFinding = report.diagnostics.find((item) =>
    item.ruleId === "code-quality.code-metrics-summary"
  );
  const codeMetricsSummary = codeMetricsSummaryFinding?.evidence?.summary ?? {
    parser: "Acorn + Babel (ESTree)",
    supportedExtensions: [".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".mts", ".cts"],
    filesFound: 0,
    filesAnalyzed: 0,
    functionsAnalyzed: 0,
    parseSkippedFiles: 0,
    unsupportedSourceFiles: 0,
    duplicateGroups: 0,
    truncated: false
  };
  const codeMetricsCoverageWarnings = report.diagnostics.filter((item) =>
    item.ruleId === "code-quality.code-metrics-coverage" &&
    item.metadata?.confidence === "coverage-warning"
  );
  const codeMetricsStatus = codeMetricsCoverageWarnings.length || !scanComplete
    ? "partial" : codeMetricsSummary.unsupportedSourceFiles > 0 ? "scoped" : "heuristic-complete";
  const changeImpactFinding = report.diagnostics.find((item) =>
    item.ruleId === "code-quality.change-impact" && item.id === "CODE-IMPACT-SUMMARY"
  );
  const staticModuleGraphCoverage = Object.freeze({
    parser: "Acorn + Babel (ESTree)",
    supportedExtensions: Object.freeze([".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".mts", ".cts"]),
    scannedFiles: scan.files.filter((file) =>
      [".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".mts", ".cts"].includes(file.extension)
    ).length,
    unsupportedModuleFiles: scan.files.filter((file) =>
      [".vue", ".svelte"].includes(file.extension) && /\\b(?:import|export)\\b/.test(file.content)
    ).length
  });
  // Preserve the original JavaScript-only field shape and meaning for existing consumers.
  const legacyJavaScriptModuleGraphCoverage = Object.freeze({
    supportedExtensions: Object.freeze([".js", ".mjs", ".cjs"]),
    scannedFiles: scan.files.filter((file) =>
      [".js", ".mjs", ".cjs"].includes(file.extension)
    ).length,
    unsupportedModuleFiles: scan.files.filter((file) =>
      [".jsx", ".ts", ".tsx", ".mts", ".cts", ".vue", ".svelte"].includes(file.extension) &&
      /\\b(?:import|export)\\b/.test(file.content)
    ).length
  });
  const changeImpactSummary = changeImpactFinding?.evidence?.summary ?? {
    status: "not-requested",
    scope: "static-relative-import-graph",
    changedFiles: [],
    matchedChangedFiles: [],
    unresolvedChangedFiles: [],
    nonModuleChangedFiles: [],
    impactedModuleCount: 0,
    directDependentCount: 0,
    transitiveDependentCount: 0,
    recommendedTestCount: 0,
    impactedModules: [],
    directDependents: [],
    transitiveDependents: [],
    recommendedTests: [],
    parseSkippedFiles: [],
    dynamicImportBoundaries: 0,
    unsupportedSourceFiles: [],
    unsupportedImportEdges: [],
    unresolvedRelativeImports: [],
    outsideProjectReferences: [],
    nonRelativeAliasReferences: [],
    coverageGaps: [],
    execution: "recommendation-only"
  };

  return Object.freeze({
    ...report,
    scoring,
    absoluteScoring: absoluteHealthScoring,
    baselineAssessment,
    engine: "JB Expert QA — Project Auditor",
    version: ENGINE_VERSION,
    target: Object.freeze({ project: basename(root) }),
    projectScan: scan.summary,
    dependencyAdvisories,
    languageAudit,
    analysisScope: Object.freeze({
      mode: "local-static",
      complete: scanComplete,
      incompleteReasons: Object.freeze(incompleteReasons),
      coverage: Object.freeze({
        truncated: scan.summary.truncated,
        oversizedFiles: scan.summary.oversizedFiles,
        unreadableFiles: scan.summary.unreadableFiles,
        skippedSymlinks: scan.summary.skippedSymlinks
      }),
      filesAnalyzed: scan.summary.filesRead,
      sourceFiles: scan.files.filter((file) => [
        ".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts", ".vue", ".svelte",
        ".html", ".htm", ".css", ".scss", ".sass", ".less", ".sql", ".prisma",
        ".sh", ".ps1", ".py", ".rb", ".php", ".java", ".kt", ".go", ".rs",
        ".cs", ".graphql", ".gql"
      ].includes(file.extension)).length,
      scannedExtensions: Object.freeze(Object.keys(scan.summary.languageCounts).sort()),
      assessmentStatus: !hasSourceFiles ? "insufficient-source" :
        (!scanComplete || deadCodeWarnings.length || codeMetricsCoverageWarnings.length || changeImpactSummary.status === "partial" ? "partial" : "scanned"),
      languageCoverage: Object.freeze({
        staticModuleGraph: staticModuleGraphCoverage,
        javascriptModuleGraph: legacyJavaScriptModuleGraphCoverage,
        cssSelectors: Object.freeze({
          parsedExtensions: Object.freeze([".css", ".scss", ".less"]),
          scannedFiles: scan.files.filter((file) => [".css", ".scss", ".sass", ".less"].includes(file.extension)).length,
          indentedSassFiles: scan.files.filter((file) => file.extension === ".sass").length
        }),
        database: Object.freeze({
          supportedExtensions: Object.freeze([".sql", ".prisma"]),
          scannedFiles: scan.files.filter((file) => [".sql", ".prisma"].includes(file.extension)).length
        }),
        dependencyAdvisories: Object.freeze({
          ecosystem: "npm",
          supportedLockfiles: Object.freeze(["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock"]),
          scannedLockfiles: scan.summary.lockFiles
        })
      }),
      codeMetrics: Object.freeze({
        status: codeMetricsStatus,
        parser: codeMetricsSummary.parser,
        supportedExtensions: Object.freeze(codeMetricsSummary.supportedExtensions),
        filesFound: codeMetricsSummary.filesFound,
        filesAnalyzed: codeMetricsSummary.filesAnalyzed,
        functionsAnalyzed: codeMetricsSummary.functionsAnalyzed,
        parseSkippedFiles: codeMetricsSummary.parseSkippedFiles,
        unsupportedSourceFiles: codeMetricsSummary.unsupportedSourceFiles,
        scopeLimited: codeMetricsSummary.unsupportedSourceFiles > 0,
        duplicateGroups: codeMetricsSummary.duplicateGroups,
        truncated: codeMetricsSummary.truncated,
        complexityFindings: report.diagnostics.filter((item) =>
          item.ruleId === "code-quality.cyclomatic-complexity"
        ).length,
        maintainabilityFindings: report.diagnostics.filter((item) =>
          item.ruleId === "code-quality.function-maintainability"
        ).length,
        coverageWarnings: codeMetricsCoverageWarnings.length
      }),
      changeImpact: Object.freeze(changeImpactSummary),
      deadCodeAnalysis: Object.freeze({
        status: deadCodeWarnings.length || !scanComplete ? "partial" : "heuristic-complete",
        coverageWarnings: deadCodeWarnings.length,
        possibleUnusedExports: possibleUnusedExports.length,
        possibleUnusedBindings: report.diagnostics.filter((item) =>
          item.ruleId === "code-quality.possibly-unused-bindings" &&
          (item.id.startsWith("CODE-DEAD-IMPORT-") || item.id.startsWith("CODE-DEAD-BINDING-"))
        ).length,
        possibleUnusedCssSelectors: report.diagnostics.filter((item) =>
          item.ruleId === "code-quality.possibly-unused-css-selectors" && item.metadata?.confidence === "review-only"
        ).length,
        possibleUnusedDeclarations: report.diagnostics.filter((item) =>
          item.ruleId === "code-quality.possibly-unused-declarations" && item.id.startsWith("CODE-DEAD-DECLARATION-")
        ).length,
        unresolvedRelativeImports: report.diagnostics.filter((item) =>
          item.ruleId === "code-quality.unresolved-relative-imports" && item.id.startsWith("CODE-IMPORT-UNRESOLVED-")
        ).length,
        dependencyCycles: report.diagnostics.filter((item) =>
          item.ruleId === "code-quality.circular-dependencies" && item.id.startsWith("CODE-CYCLE-") && item.metadata?.confidence === "review-only"
        ).length
      }),
      networkRequests: dependencyAdvisories.networkRequests ?? 0,
      dependencyAdvisoryLookup: dependencyAdvisories.enabled,
      dependencyAdvisoryStatus: dependencyAdvisories.status,
      secretsCopiedToReport: false,
      limitations: Object.freeze([
        "Static pattern checks require manual review and can produce false positives.",
        "Unused-export reachability is a conservative Acorn/Babel module-graph heuristic for JavaScript, JSX and TypeScript imports; external consumers, dynamic loading, reflection, custom aliases and Vue/Svelte component internals may be invisible.",
        "Advanced cyclomatic-complexity, function-maintainability and duplicate-body metrics parse .js/.mjs/.cjs with Acorn and .jsx/.ts/.tsx/.mts/.cts with Babel ESTree. Vue/Svelte single-file components and other language files remain outside this parser profile.",
        "Dependency CVEs and current package versions are not checked because no advisory service is queried.",
        "Change-impact analysis is recommendation-only and uses a bounded reverse dependency graph for relative JavaScript, JSX and TypeScript imports. Non-literal dynamic loading, unresolved paths, custom aliases and Vue/Svelte component internals limit test selection.",
        "The scanner does not execute project code, install dependencies, or connect to the database.",
        ...(dependencyAdvisories.enabled ? [
          "When enabled, only package names and exact versions from supported npm lockfiles or pinned manifests are sent to OSV.dev; source code and credentials are not sent.",
          ...(dependencyAdvisories.complete ? [] : ["Dependency advisory coverage is partial or unavailable; see dependencyAdvisories status and message."])
        ] : ["Online dependency advisory lookup is disabled for this profile."]),
        ...(scanComplete ? [] : ["The scan is incomplete; the result is blocked until omitted files can be inspected."])
      ])
    })
  });
}
