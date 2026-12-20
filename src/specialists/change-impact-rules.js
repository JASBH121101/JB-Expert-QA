import path from "node:path";
import { builtinModules } from "node:module";
import { parseSourceFile, SUPPORTED_MODULE_EXTENSIONS } from "../adapters/ast/parse-source.js";

const MODULE_EXTENSIONS = new Set(SUPPORTED_MODULE_EXTENSIONS);
const UNSUPPORTED_MODULE_EXTENSIONS = new Set([".vue", ".svelte"]);
const MODULE_LIKE_EXTENSIONS = new Set([...MODULE_EXTENSIONS, ...UNSUPPORTED_MODULE_EXTENSIONS]);
const NODE_BUILTIN_MODULES = new Set(builtinModules.flatMap((name) => [name, "node:" + name]));
const IMPACT_DETAIL_LIMIT = 100;
const TEST_PATH = /(?:^|\/)(?:tests?|__tests__|spec)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/i;

function isTestFile(filePath) {
  return TEST_PATH.test(filePath);
}

function isInsideProject(filePath) {
  return filePath !== ".." && !filePath.startsWith("../") && !path.posix.isAbsolute(filePath);
}

function normalizeChangedPath(value) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError("Each changed file must be a non-empty relative path");
  }
  const rawPath = value.trim().replace(/\\/g, "/");
  if (/^[a-z]:\//i.test(rawPath)) {
    throw new TypeError("Changed file paths must stay inside the project root");
  }
  const normalized = path.posix.normalize(rawPath.replace(/^\.\//, ""));
  if (!isInsideProject(normalized) || normalized === ".") {
    throw new TypeError("Changed file paths must stay inside the project root");
  }
  return normalized;
}

function walk(node, visit, ancestors = []) {
  if (!node || typeof node !== "object") return;
  if (typeof node.type === "string") visit(node, ancestors);
  const nextAncestors = typeof node.type === "string" ? [...ancestors, node] : ancestors;
  for (const [key, value] of Object.entries(node)) {
    if (key === "loc" || key === "start" || key === "end") continue;
    if (Array.isArray(value)) {
      for (const child of value) walk(child, visit, nextAncestors);
    } else if (value && typeof value === "object") {
      walk(value, visit, nextAncestors);
    }
  }
}

function literalSource(node) {
  return ["Literal", "StringLiteral"].includes(node?.type) && typeof node.value === "string"
    ? node.value : null;
}

function findNestedLiteralSource(node, depth = 0) {
  if (!node || typeof node !== "object" || depth > 12) return null;
  const direct = literalSource(node);
  if (direct !== null) return direct;
  for (const [key, value] of Object.entries(node)) {
    if (key === "loc" || key === "start" || key === "end" || key === "leadingComments" ||
        key === "trailingComments" || key === "innerComments") continue;
    if (Array.isArray(value)) {
      for (const child of value) {
        const found = findNestedLiteralSource(child, depth + 1);
        if (found !== null) return found;
      }
    } else if (value && typeof value === "object") {
      const found = findNestedLiteralSource(value, depth + 1);
      if (found !== null) return found;
    }
  }
  return null;
}

function isImportMetaMember(node, property) {
  return node?.type === "MemberExpression" &&
    node.object?.type === "MetaProperty" &&
    node.object.meta?.name === "import" &&
    node.object.property?.name === "meta" &&
    (node.computed ? node.property?.value === property : node.property?.name === property);
}

function packageNameFromSpecifier(specifier) {
  const parts = specifier.split("/");
  return specifier.startsWith("@") && parts.length > 1
    ? parts.slice(0, 2).join("/")
    : parts[0];
}

function declaredPackageNames(context) {
  const external = new Set();
  const local = new Set();
  for (const manifest of context.packageManifests ?? []) {
    const data = manifest?.data;
    if (!data || typeof data !== "object") continue;
    if (typeof data.name === "string" && data.name) local.add(data.name);
    for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
      const dependencies = data[field];
      if (!dependencies || typeof dependencies !== "object" || Array.isArray(dependencies)) continue;
      for (const [name, version] of Object.entries(dependencies)) {
        if (typeof version === "string" && /^(?:workspace:|file:|link:|portal:)/i.test(version.trim())) {
          local.add(name);
        } else {
          external.add(name);
        }
      }
    }
  }
  return { external, local };
}

function moduleCandidates(importerPath, specifier) {
  const resourcePath = specifier.split(/[?#]/, 1)[0];
  if (!resourcePath) return [];
  const joined = path.posix.normalize(path.posix.join(path.posix.dirname(importerPath), resourcePath));
  if (!isInsideProject(joined)) return [];
  const candidates = [joined];
  const requestedExtension = path.posix.extname(joined).toLowerCase();
  if (requestedExtension) {
    const stem = joined.slice(0, -requestedExtension.length);
    const typedReplacements = requestedExtension === ".js" ? [".ts", ".tsx", ".jsx"]
      : requestedExtension === ".mjs" ? [".mts"]
        : requestedExtension === ".cjs" ? [".cts"] : [];
    for (const extension of typedReplacements) candidates.push(stem + extension);
  } else {
    for (const extension of MODULE_EXTENSIONS) candidates.push(joined + extension);
    for (const extension of UNSUPPORTED_MODULE_EXTENSIONS) candidates.push(joined + extension);
    for (const extension of MODULE_EXTENSIONS) candidates.push(path.posix.join(joined, "index" + extension));
    for (const extension of UNSUPPORTED_MODULE_EXTENSIONS) candidates.push(path.posix.join(joined, "index" + extension));
  }
  return candidates;
}

function analyzeModuleImports(file) {
  const ast = parseSourceFile(file).ast;
  const references = [];
  let dynamicBoundaries = 0;

  walk(ast, (node, ancestors) => {
    if (node.type === "ImportDeclaration" || node.type === "ExportNamedDeclaration" ||
        node.type === "ExportAllDeclaration") {
      const source = literalSource(node.source);
      if (source !== null) references.push(source);
    } else if (node.type === "TSImportEqualsDeclaration") {
      const source = literalSource(node.moduleReference?.expression);
      if (source === null) dynamicBoundaries += 1;
      else references.push(source);
    } else if (node.type === "ImportExpression") {
      // Some ESTree-compatible TypeScript ASTs contain an ImportExpression
      // beneath TSImportType. That is a compile-time type reference, not a
      // runtime dynamic import boundary; TSImportType handles its resolution.
      if (ancestors.some((ancestor) => ancestor.type === "TSImportType")) return;
      const source = literalSource(node.source);
      if (source === null) dynamicBoundaries += 1;
      else references.push(source);
    } else if (node.type === "TSImportType") {
      // Babel may expose the import type's module argument as a direct Literal
      // or as a TypeScript literal-type wrapper in ESTree compatibility mode.
      const source = literalSource(node.source) ?? findNestedLiteralSource(node.argument);
      if (source === null) dynamicBoundaries += 1;
      else references.push(source);
    } else if (node.type === "NewExpression" && node.callee?.type === "Identifier" &&
        node.callee.name === "URL" && isImportMetaMember(node.arguments?.[1], "url")) {
      const source = literalSource(node.arguments?.[0]);
      if (source !== null) references.push(source);
    } else if (node.type === "CallExpression" && node.callee?.type === "Identifier" &&
        node.callee.name === "require") {
      const source = literalSource(node.arguments?.[0]);
      if (source === null) dynamicBoundaries += 1;
      else references.push(source);
    } else if (node.type === "CallExpression" && node.callee?.type === "MemberExpression" &&
        node.callee.object?.type === "Identifier" && node.callee.object.name === "require" &&
        (node.callee.computed ? node.callee.property?.value : node.callee.property?.name) === "resolve") {
      const source = literalSource(node.arguments?.[0]);
      if (source === null) dynamicBoundaries += 1;
      else references.push(source);
    } else if (node.type === "CallExpression" && node.callee?.type === "MemberExpression" &&
        (isImportMetaMember(node.callee, "glob") || isImportMetaMember(node.callee, "globEager"))) {
      // Glob expansion depends on bundler configuration and must not imply complete coverage.
      dynamicBoundaries += 1;
    } else if (node.type === "CallExpression" && node.callee?.type === "MemberExpression" &&
        node.callee.object?.type === "Identifier" && node.callee.object.name === "System" &&
        (node.callee.computed ? node.callee.property?.value : node.callee.property?.name) === "import") {
      const source = literalSource(node.arguments?.[0]);
      if (source === null) dynamicBoundaries += 1;
      else references.push(source);
    }
  });

  return { references, dynamicBoundaries };
}

function buildImpact(context, changedFiles) {
  const files = context.projectFiles ?? [];
  const byPath = new Map(files.map((file) => [file.path, file]));
  const moduleFiles = files.filter((file) => MODULE_EXTENSIONS.has(file.extension));
  const reverseDependencies = new Map();
  const parseSkippedFiles = [];
  const unresolvedRelativeImports = [];
  const unsupportedImportEdges = [];
  const outsideProjectReferences = [];
  const nonRelativeAliasReferences = [];
  let dynamicImportBoundaries = 0;
  const { external: declaredPackages, local: localPackages } = declaredPackageNames(context);

  for (const file of moduleFiles) {
    let analysis;
    try {
      analysis = analyzeModuleImports(file);
    } catch {
      parseSkippedFiles.push(file.path);
      continue;
    }
    dynamicImportBoundaries += analysis.dynamicBoundaries;

    for (const specifier of analysis.references) {
      if (!specifier.startsWith(".")) {
        const packageName = packageNameFromSpecifier(specifier);
        const knownAlias = /^(?:@\/|~\/|#|src\/)/.test(specifier);
        const isExternalScheme = /^(?:https?|data|node):/i.test(specifier);
        const isBuiltin = NODE_BUILTIN_MODULES.has(packageName) ||
          NODE_BUILTIN_MODULES.has(specifier);
        if (knownAlias || localPackages.has(packageName) ||
            (!isExternalScheme && !isBuiltin && !declaredPackages.has(packageName))) {
          nonRelativeAliasReferences.push({ importer: file.path, specifier, packageName });
        }
        continue;
      }
      const joinedTarget = path.posix.normalize(path.posix.join(path.posix.dirname(file.path), specifier));
      if (!isInsideProject(joinedTarget)) {
        outsideProjectReferences.push({ importer: file.path, specifier });
        continue;
      }
      const candidates = moduleCandidates(file.path, specifier);
      if (!candidates.length) continue;
      const resolvedPath = candidates.find((candidate) => byPath.has(candidate));
      if (!resolvedPath) {
        const requestedExtension = path.posix.extname(specifier.split(/[?#]/, 1)[0]).toLowerCase();
        const explicitUnsupportedTarget = Boolean(requestedExtension) &&
          !MODULE_EXTENSIONS.has(requestedExtension) &&
          !UNSUPPORTED_MODULE_EXTENSIONS.has(requestedExtension);
        const expectedModule = candidates.some((candidate) =>
          MODULE_LIKE_EXTENSIONS.has(path.posix.extname(candidate)));
        if (explicitUnsupportedTarget) {
          // The scanner intentionally excludes binary/unknown asset formats.
          // An explicit import to one of them is still a dependency edge the
          // static JS/TS graph cannot traverse, even when the target was not read.
          unsupportedImportEdges.push({ importer: file.path, target: joinedTarget });
        } else if (expectedModule) {
          unresolvedRelativeImports.push({
            importer: file.path,
            specifier
          });
        }
        continue;
      }
      const extension = byPath.get(resolvedPath).extension;
      if (!MODULE_EXTENSIONS.has(extension)) {
        unsupportedImportEdges.push({
          importer: file.path,
          target: resolvedPath
        });
        // The importer is still a known dependent even when the target parser is unsupported.
        const importers = reverseDependencies.get(resolvedPath) ?? new Set();
        importers.add(file.path);
        reverseDependencies.set(resolvedPath, importers);
        continue;
      }
      const importers = reverseDependencies.get(resolvedPath) ?? new Set();
      importers.add(file.path);
      reverseDependencies.set(resolvedPath, importers);
    }
  }

  const unsupportedSourceFiles = files
    .filter((file) => UNSUPPORTED_MODULE_EXTENSIONS.has(file.extension) &&
      /\b(?:import|export)\b/.test(file.content))
    .map((file) => file.path);

  const matchedChangedFiles = [];
  const unresolvedChangedFiles = [];
  for (const changedPath of changedFiles) {
    if (byPath.has(changedPath)) matchedChangedFiles.push(changedPath);
    else unresolvedChangedFiles.push(changedPath);
  }

  const distances = new Map();
  const queue = [];
  for (const changedPath of matchedChangedFiles) {
    distances.set(changedPath, 0);
    queue.push(changedPath);
  }

  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const target = queue[cursor];
    const nextDistance = distances.get(target) + 1;
    for (const importer of reverseDependencies.get(target) ?? []) {
      if (distances.has(importer)) continue;
      distances.set(importer, nextDistance);
      queue.push(importer);
    }
  }

  const nonModuleChangedFiles = matchedChangedFiles.filter((filePath) =>
    !MODULE_EXTENSIONS.has(byPath.get(filePath).extension)
  );
  const impactedModules = [...distances.keys()].sort();
  const directDependents = impactedModules.filter((filePath) => distances.get(filePath) === 1);
  const transitiveDependents = impactedModules.filter((filePath) => distances.get(filePath) > 1);
  const recommendedTests = impactedModules.filter((filePath) => isTestFile(filePath)).sort();
  const unsupportedTestFiles = unsupportedSourceFiles.filter((filePath) => isTestFile(filePath));

  const scanSummary = context.projectScan?.summary ?? {};
  const sortedMatchedChangedFiles = matchedChangedFiles.sort();
  const sortedUnresolvedChangedFiles = unresolvedChangedFiles.sort();
  const sortedNonModuleChangedFiles = nonModuleChangedFiles.sort();
  const sortedParseSkippedFiles = parseSkippedFiles.sort();
  const detailCollections = {
    matchedChangedFiles: sortedMatchedChangedFiles,
    unresolvedChangedFiles: sortedUnresolvedChangedFiles,
    nonModuleChangedFiles: sortedNonModuleChangedFiles,
    parseSkippedFiles: sortedParseSkippedFiles,
    unsupportedSourceFiles,
    unsupportedImportEdges,
    unresolvedRelativeImports,
    outsideProjectReferences,
    nonRelativeAliasReferences
  };
  const detailCounts = Object.fromEntries(
    Object.entries(detailCollections).map(([name, items]) => [name, items.length])
  );
  const detailTruncation = Object.fromEntries(
    Object.entries(detailCollections).map(([name, items]) => [name, items.length > IMPACT_DETAIL_LIMIT])
  );
  const hasTruncatedDetails = Object.values(detailTruncation).some(Boolean);
  const coverageGaps = [];
  if (scanSummary.truncated) coverageGaps.push("The project file scan reached a configured limit.");
  if ((scanSummary.oversizedFiles ?? 0) > 0) coverageGaps.push("One or more oversized files were not read.");
  if ((scanSummary.unreadableFiles ?? 0) > 0) coverageGaps.push("One or more files could not be read.");
  if ((scanSummary.skippedSymlinks ?? 0) > 0) coverageGaps.push("Symbolic links were skipped and may hide dependent modules.");
  if (parseSkippedFiles.length) coverageGaps.push("Some supported JavaScript, JSX or TypeScript modules could not be parsed.");
  if (dynamicImportBoundaries > 0) coverageGaps.push("Non-literal import() or require() calls create unresolved runtime boundaries.");
  if (unsupportedSourceFiles.length || unsupportedImportEdges.length) {
    coverageGaps.push("Some imported targets use Vue/Svelte components, stylesheets, data files or other asset formats outside the supported static module graph.");
  }
  if (unresolvedRelativeImports.length) coverageGaps.push("Some relative module specifiers could not be resolved within the scan.");
  if (outsideProjectReferences.length) coverageGaps.push("Some relative imports resolve outside the scanned project root.");
  if (unresolvedChangedFiles.length) coverageGaps.push("One or more changed paths are not present in the current scan.");
  if (unsupportedTestFiles.length) coverageGaps.push("Some test files use Vue or Svelte component syntax outside the supported module profile.");
  if (nonModuleChangedFiles.length) coverageGaps.push("Some changed files are not supported source modules, so asset/configuration/data dependencies are not selected.");
  if (impactedModules.length > 100) coverageGaps.push("The impact graph exceeds the 100-path report limit; some impacted paths are omitted.");
  if (nonRelativeAliasReferences.length) coverageGaps.push("Some non-relative import specifiers may be custom aliases, package imports or undeclared virtual modules and could not be resolved against declared package dependencies.");
  if (hasTruncatedDetails) coverageGaps.push("One or more impact diagnostic detail lists exceed the 100-entry report limit; totals remain available but only the first 100 details are included.");

  return {
    status: coverageGaps.length ? "partial" : "complete",
    scope: "static-relative-import-graph",
    detailLimit: IMPACT_DETAIL_LIMIT,
    detailCounts,
    detailTruncation,
    changedFiles,
    matchedChangedFiles: sortedMatchedChangedFiles.slice(0, IMPACT_DETAIL_LIMIT),
    matchedChangedFilesTruncated: detailTruncation.matchedChangedFiles,
    unresolvedChangedFiles: sortedUnresolvedChangedFiles.slice(0, IMPACT_DETAIL_LIMIT),
    unresolvedChangedFilesTruncated: detailTruncation.unresolvedChangedFiles,
    nonModuleChangedFiles: sortedNonModuleChangedFiles.slice(0, IMPACT_DETAIL_LIMIT),
    nonModuleChangedFilesTruncated: detailTruncation.nonModuleChangedFiles,
    impactedModuleCount: impactedModules.length,
    directDependentCount: directDependents.length,
    transitiveDependentCount: transitiveDependents.length,
    recommendedTestCount: recommendedTests.length,
    impactedModules: impactedModules.slice(0, IMPACT_DETAIL_LIMIT),
    impactedModulesTruncated: impactedModules.length > IMPACT_DETAIL_LIMIT,
    directDependents: directDependents.slice(0, IMPACT_DETAIL_LIMIT),
    directDependentsTruncated: directDependents.length > IMPACT_DETAIL_LIMIT,
    transitiveDependents: transitiveDependents.slice(0, IMPACT_DETAIL_LIMIT),
    transitiveDependentsTruncated: transitiveDependents.length > IMPACT_DETAIL_LIMIT,
    recommendedTests: recommendedTests.slice(0, IMPACT_DETAIL_LIMIT),
    recommendedTestsTruncated: recommendedTests.length > IMPACT_DETAIL_LIMIT,
    parseSkippedFiles: sortedParseSkippedFiles.slice(0, IMPACT_DETAIL_LIMIT),
    parseSkippedFilesTruncated: detailTruncation.parseSkippedFiles,
    dynamicImportBoundaries,
    unsupportedSourceFiles: unsupportedSourceFiles.slice(0, IMPACT_DETAIL_LIMIT),
    unsupportedSourceFilesTruncated: detailTruncation.unsupportedSourceFiles,
    unsupportedImportEdges: unsupportedImportEdges.slice(0, IMPACT_DETAIL_LIMIT),
    unsupportedImportEdgesTruncated: detailTruncation.unsupportedImportEdges,
    unresolvedRelativeImports: unresolvedRelativeImports.slice(0, IMPACT_DETAIL_LIMIT),
    unresolvedRelativeImportsTruncated: detailTruncation.unresolvedRelativeImports,
    outsideProjectReferences: outsideProjectReferences.slice(0, IMPACT_DETAIL_LIMIT),
    outsideProjectReferencesTruncated: detailTruncation.outsideProjectReferences,
    nonRelativeAliasReferences: nonRelativeAliasReferences.slice(0, IMPACT_DETAIL_LIMIT),
    nonRelativeAliasReferencesTruncated: detailTruncation.nonRelativeAliasReferences,
    coverageGaps,
    execution: "recommendation-only"
  };
}

export const changeImpactRules = Object.freeze([
  {
    id: "code-quality.change-impact",
    specialist: "code-quality",
    evaluate(context) {
      const changedFiles = context.changedFiles ?? [];
      if (!changedFiles.length) return [];
      const summary = buildImpact(context, changedFiles);
      const severity = "info";
      return [{
        id: "CODE-IMPACT-SUMMARY",
        title: "Change impact and recommended regression tests",
        description: summary.recommendedTestCount +
          " test file(s) are statically connected to the changed modules. This is a recommendation only; no tests were executed.",
        severity,
        location: summary.matchedChangedFiles.join(", ") || summary.changedFiles.join(", "),
        recommendation: summary.recommendedTestCount
          ? "Run the recommended test files and retain the full regression suite for final certification."
          : "No statically connected test file was identified. Run the project's full regression suite before certification.",
        evidence: { summary },
        metadata: {
          detector: "bounded-static-reverse-dependency-graph",
          confidence: summary.status === "complete" ? "review-only" : "coverage-warning",
          classification: "observation",
          execution: "recommendation-only"
        }
      }];
    }
  }
]);

export { normalizeChangedPath };
