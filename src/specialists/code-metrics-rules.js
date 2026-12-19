import { createHash } from "node:crypto";
import { parse, tokenizer } from "acorn";

const JAVASCRIPT_EXTENSIONS = new Set([".js", ".mjs", ".cjs"]);
const OTHER_SOURCE_EXTENSIONS = new Set([
  ".jsx", ".ts", ".tsx", ".mts", ".cts", ".vue", ".svelte",
  ".py", ".rb", ".php", ".java", ".kt", ".go", ".rs", ".cs"
]);
const TEST_PATH = /(?:^|\/)(?:tests?|__tests__|package-tests?|spec)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/i;
const FUNCTION_TYPES = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
const NESTING_TYPES = new Set([
  "IfStatement", "ForStatement", "ForInStatement", "ForOfStatement",
  "WhileStatement", "DoWhileStatement", "SwitchStatement", "CatchClause",
  "ConditionalExpression"
]);
const DEFAULT_LIMITS = Object.freeze({
  maxFiles: 1200,
  maxFunctionsPerFile: 500,
  maxTotalFunctions: 20000,
  maxTokensPerFile: 120000,
  minDuplicateTokens: 48,
  minDuplicateLines: 6
});
const analysisCache = new WeakMap();

function isProductionFile(file) {
  return !TEST_PATH.test(file.path);
}

function isFunction(node) {
  return Boolean(node && FUNCTION_TYPES.has(node.type));
}

function walkAst(node, visit, parent = null, grandparent = null) {
  if (!node || typeof node !== "object") return;
  if (typeof node.type === "string") visit(node, parent, grandparent);
  for (const [key, value] of Object.entries(node)) {
    if (key === "loc" || key === "start" || key === "end") continue;
    if (Array.isArray(value)) {
      for (const child of value) walkAst(child, visit, node, parent);
    } else if (value && typeof value === "object") {
      walkAst(value, visit, node, parent);
    }
  }
}

function parseJavaScript(source) {
  const common = {
    ecmaVersion: "latest",
    locations: true,
    allowHashBang: true
  };
  try {
    return parse(source, { ...common, sourceType: "module" });
  } catch (moduleError) {
    try {
      return parse(source, {
        ...common,
        sourceType: "script",
        allowReturnOutsideFunction: true
      });
    } catch {
      throw moduleError;
    }
  }
}

function tokenValue(token) {
  if (token.value === undefined) return "";
  if (typeof token.value === "string" || typeof token.value === "number" ||
      typeof token.value === "boolean") return String(token.value);
  try { return JSON.stringify(token.value); } catch { return "[value]"; }
}

function tokenizeSource(source, maximum) {
  const input = tokenizer(source, {
    ecmaVersion: "latest",
    sourceType: "module",
    locations: true,
    allowHashBang: true
  });
  const tokens = [];
  while (true) {
    const token = input.getToken();
    if (token.type.label === "eof") break;
    if (tokens.length >= maximum) return { tokens, truncated: true };
    tokens.push({
      label: token.type.label,
      value: tokenValue(token),
      start: token.start,
      end: token.end,
      line: token.loc?.start?.line ?? 1,
    });
  }
  return { tokens, truncated: false };
}

function functionName(node, parent, grandparent) {
  if (node.id?.name) return node.id.name;
  if (parent?.type === "VariableDeclarator" && parent.id?.type === "Identifier") {
    return parent.id.name;
  }
  if (parent?.type === "AssignmentExpression") {
    if (parent.left?.type === "Identifier") return parent.left.name;
    if (parent.left?.type === "MemberExpression") {
      return parent.left.property?.name ?? parent.left.property?.value ?? "assigned-method";
    }
  }
  if (parent?.type === "Property" || parent?.type === "MethodDefinition" ||
      parent?.type === "PropertyDefinition") {
    return parent.key?.name ?? parent.key?.value ?? "object-method";
  }
  if (grandparent?.type === "ExportDefaultDeclaration") return "default-export";
  return "anonymous";
}

function measureFunction(node, source, parent, grandparent) {
  let cyclomaticComplexity = 1;
  let cognitiveComplexity = 0;
  let maximumNestingDepth = 0;
  let branchCount = 0;
  const body = node.body;
  const visit = (current, depth, parentNode) => {
    if (!current || typeof current !== "object") return;
    if (current !== node && isFunction(current)) return;

    let childDepth = depth;
    if (NESTING_TYPES.has(current.type)) {
      if (current.type !== "SwitchStatement") cyclomaticComplexity += 1;
      cognitiveComplexity += 1 + depth;
      branchCount += 1;
      childDepth = depth + 1;
      maximumNestingDepth = Math.max(maximumNestingDepth, childDepth);
    } else if (current.type === "LogicalExpression" &&
        ["&&", "||", "??"].includes(current.operator)) {
      cyclomaticComplexity += 1;
      cognitiveComplexity += 1;
      branchCount += 1;
    } else if (current.type === "SwitchCase" && current.test !== null) {
      cyclomaticComplexity += 1;
      branchCount += 1;
    }

    for (const [key, value] of Object.entries(current)) {
      if (key === "loc" || key === "start" || key === "end") continue;
      if (Array.isArray(value)) {
        for (const child of value) visit(child, childDepth, current);
      } else if (value && typeof value === "object") {
        visit(value, childDepth, current);
      }
    }
  };
  if (body) visit(body, 0, node);

  const startLine = node.loc?.start?.line ?? 1;
  const endLine = node.loc?.end?.line ?? startLine;
  const lineCount = Math.max(1, endLine - startLine + 1);
  const parameterCount = Array.isArray(node.params) ? node.params.length : 0;
  const name = functionName(node, parent, grandparent);
  const score = Math.max(0, Math.min(100, Math.round(
    100 -
    Math.max(0, cyclomaticComplexity - 5) * 2.2 -
    Math.max(0, cognitiveComplexity - 8) * 1.1 -
    Math.max(0, lineCount - 40) * 0.45 -
    Math.max(0, parameterCount - 4) * 4 -
    Math.max(0, maximumNestingDepth - 3) * 6
  )));

  return {
    name,
    startLine,
    endLine,
    lineCount,
    parameterCount,
    cyclomaticComplexity,
    cognitiveComplexity,
    maximumNestingDepth,
    branchCount,
    maintainabilityScore: score,
    start: body?.start ?? node.start,
    end: body?.end ?? node.end,
    bodyType: body?.type ?? null
  };
}

function duplicateFingerprint(tokens, bodyStart, bodyEnd, minimumTokens, minimumLines, source) {
  if (typeof bodyStart !== "number" || typeof bodyEnd !== "number") return null;
  let low = 0;
  let high = tokens.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (tokens[middle].start < bodyStart) low = middle + 1;
    else high = middle;
  }
  const normalizedTokens = [];
  for (let index = low; index < tokens.length && tokens[index].end <= bodyEnd; index += 1) {
    normalizedTokens.push(tokens[index].label + ":" + tokens[index].value);
  }
  const executableLines = new Set();
  for (let index = low; index < tokens.length && tokens[index].end <= bodyEnd; index += 1) {
    executableLines.add(tokens[index].line ?? 1);
  }
  const bodyLines = executableLines.size;
  if (normalizedTokens.length < minimumTokens || bodyLines < minimumLines) return null;
  const normalized = normalizedTokens.join("|");
  return {
    fingerprint: createHash("sha256").update(normalized).digest("hex"),
    tokenCount: normalizedTokens.length,
    lineCount: bodyLines
  };
}

function safePositiveInteger(value, fallback) {
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

function analyzeProject(context) {
  if (context && typeof context === "object" && analysisCache.has(context)) {
    return analysisCache.get(context);
  }

  const limits = DEFAULT_LIMITS;
  const sourceFiles = (context.projectFiles ?? []).filter((file) =>
    isProductionFile(file) && JAVASCRIPT_EXTENSIONS.has(file.extension)
  );
  const excludedFiles = (context.projectFiles ?? []).filter((file) =>
    isProductionFile(file) && OTHER_SOURCE_EXTENSIONS.has(file.extension)
  );
  const selectedFiles = sourceFiles.slice(0, limits.maxFiles);
  const functions = [];
  const perFileFunctionCounts = new Map();
  const duplicateCandidates = new Map();
  const parseSkipped = [];
  let functionsTruncated = false;
  let tokensTruncated = false;

  for (const file of selectedFiles) {
    let ast;
    try {
      ast = parseJavaScript(file.content);
    } catch (error) {
      parseSkipped.push({
        path: file.path,
        message: String(error?.message ?? "JavaScript parse failed").slice(0, 180)
      });
      continue;
    }

    const tokenResult = tokenizeSource(file.content, limits.maxTokensPerFile);
    if (tokenResult.truncated) {
      tokensTruncated = true;
    }
    walkAst(ast, (node, parent, grandparent) => {
      if (!isFunction(node)) return;
      if (functions.length >= limits.maxTotalFunctions) {
        functionsTruncated = true;
        return;
      }
      const perFileCount = perFileFunctionCounts.get(file.path) ?? 0;
      if (perFileCount >= limits.maxFunctionsPerFile) {
        functionsTruncated = true;
        return;
      }
      perFileFunctionCounts.set(file.path, perFileCount + 1);
      const metrics = measureFunction(node, file.content, parent, grandparent);
      const item = { path: file.path, ...metrics };
      functions.push(item);

      if (node.body?.type !== "BlockStatement" || tokenResult.truncated) return;
      const duplicate = duplicateFingerprint(
        tokenResult.tokens,
        node.body.start,
        node.body.end,
        limits.minDuplicateTokens,
        limits.minDuplicateLines,
        file.content
      );
      if (!duplicate) return;
      if (!duplicateCandidates.has(duplicate.fingerprint)) {
        duplicateCandidates.set(duplicate.fingerprint, {
          fingerprint: duplicate.fingerprint,
          tokenCount: duplicate.tokenCount,
          lineCount: duplicate.lineCount,
          occurrences: []
        });
      }
      duplicateCandidates.get(duplicate.fingerprint).occurrences.push({
        path: file.path,
        name: metrics.name,
        startLine: metrics.startLine,
        endLine: metrics.endLine
      });
    });
  }

  const duplicateGroups = [...duplicateCandidates.values()]
    .filter((item) => item.occurrences.length > 1)
    .sort((left, right) => right.occurrences.length - left.occurrences.length ||
      left.fingerprint.localeCompare(right.fingerprint));
  const summary = Object.freeze({
    parser: "Acorn",
    supportedExtensions: [".js", ".mjs", ".cjs"],
    filesFound: sourceFiles.length,
    filesAnalyzed: selectedFiles.length - parseSkipped.length,
    functionsAnalyzed: functions.length,
    parseSkippedFiles: parseSkipped.length,
    unsupportedSourceFiles: excludedFiles.length,
    duplicateGroups: duplicateGroups.length,
    truncated: sourceFiles.length > selectedFiles.length || functionsTruncated || tokensTruncated,
    parseSkipped: parseSkipped.slice(0, 30),
    excludedExtensions: [...new Set(excludedFiles.map((file) => file.extension))].sort(),
    limits
  });
  const analysis = { functions, duplicateGroups, parseSkipped, summary };
  if (context && typeof context === "object") analysisCache.set(context, analysis);
  return analysis;
}

function threshold(context, key, fallback) {
  return safePositiveInteger(context.thresholds?.[key], fallback);
}

function safeId(value) {
  return String(value).replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 100) || "source";
}

export const codeMetricsRules = Object.freeze([
  {
    id: "code-quality.cyclomatic-complexity",
    specialist: "code-quality",
    evaluate(context) {
      const maximum = threshold(context, "maxCyclomaticComplexity", 10);
      return analyzeProject(context).functions
        .filter((item) => item.cyclomaticComplexity > maximum)
        .map((item) => ({
          id: "CODE-COMPLEXITY-" + safeId(item.path) + "-" + item.startLine,
          title: "Function has elevated cyclomatic complexity",
          description: item.path + ":" + item.startLine + " — " + item.name +
            " has cyclomatic complexity " + item.cyclomaticComplexity +
            ", above the configured review threshold of " + maximum + ".",
          severity: "info",
          classification: "observation",
          location: item.path + ":" + item.startLine,
          recommendation: "Reduce decision-path density by extracting cohesive helpers, simplifying nested branches, or replacing repeated branching with data-driven logic. Preserve behavior with focused tests before refactoring.",
          evidence: {
            kind: "cyclomatic-complexity",
            path: item.path,
            functionName: item.name,
            startLine: item.startLine,
            endLine: item.endLine,
            lineCount: item.lineCount,
            cyclomaticComplexity: item.cyclomaticComplexity,
            threshold: maximum,
            branchCount: item.branchCount,
            cognitiveComplexity: item.cognitiveComplexity
          },
          metadata: { confidence: "review-only", detector: "acorn-ast-cyclomatic-complexity" }
        }));
    }
  },
  {
    id: "code-quality.function-maintainability",
    specialist: "code-quality",
    evaluate(context) {
      const maximumLines = threshold(context, "maxFunctionLines", 80);
      const maximumParameters = threshold(context, "maxFunctionParameters", 5);
      const maximumNesting = threshold(context, "maxNestingDepth", 4);
      const maximumCognitive = threshold(context, "maxCognitiveComplexity", 18);
      return analyzeProject(context).functions.flatMap((item) => {
        const signals = [];
        if (item.lineCount > maximumLines) signals.push("function-lines");
        if (item.parameterCount > maximumParameters) signals.push("parameter-count");
        if (item.maximumNestingDepth > maximumNesting) signals.push("nesting-depth");
        if (item.cognitiveComplexity > maximumCognitive) signals.push("cognitive-complexity");
        if (!signals.length && item.maintainabilityScore >= 55) return [];
        return [{
          id: "CODE-MAINTAIN-" + safeId(item.path) + "-" + item.startLine,
          title: "Function has maintainability pressure",
          description: item.path + ":" + item.startLine + " — " + item.name +
            " spans " + item.lineCount + " line(s), has " + item.parameterCount +
            " parameter(s), nesting depth " + item.maximumNestingDepth +
            " and a heuristic maintainability score of " + item.maintainabilityScore + "/100.",
          severity: "info",
          classification: "observation",
          location: item.path + ":" + item.startLine,
          recommendation: "Review whether this function has multiple responsibilities. Consider extracting cohesive operations, reducing parameter coupling, flattening nested control flow and keeping the public contract stable.",
          evidence: {
            kind: "function-maintainability",
            path: item.path,
            functionName: item.name,
            startLine: item.startLine,
            endLine: item.endLine,
            lineCount: item.lineCount,
            parameterCount: item.parameterCount,
            cyclomaticComplexity: item.cyclomaticComplexity,
            cognitiveComplexity: item.cognitiveComplexity,
            maximumNestingDepth: item.maximumNestingDepth,
            maintainabilityScore: item.maintainabilityScore,
            signals,
            thresholds: {
              maxFunctionLines: maximumLines,
              maxFunctionParameters: maximumParameters,
              maxNestingDepth: maximumNesting,
              maxCognitiveComplexity: maximumCognitive
            }
          },
          metadata: {
            confidence: "review-only",
            scoreKind: "heuristic-not-standardized-maintainability-index",
            detector: "acorn-ast-function-maintainability"
          }
        }];
      });
    }
  },
  {
    id: "code-quality.duplicate-function-bodies",
    specialist: "code-quality",
    evaluate(context) {
      return analyzeProject(context).duplicateGroups.map((group, index) => {
        const occurrences = group.occurrences;
        const first = occurrences[0];
        return {
          id: "CODE-DUPLICATE-" + safeId(first.path) + "-" + first.startLine + "-" + (index + 1),
          title: "Function body is duplicated",
          description: group.occurrences.length + " functions share the same normalized executable token sequence (" +
            group.tokenCount + " tokens across " + group.lineCount + " body lines).",
          severity: "info",
          classification: "observation",
          location: first.path + ":" + first.startLine,
          recommendation: "Review whether the repeated behavior should be extracted into a shared helper or module. Preserve intentional boundary-specific logic and add regression tests before consolidation.",
          evidence: {
            kind: "duplicate-function-body",
            fingerprint: group.fingerprint.slice(0, 16),
            tokenCount: group.tokenCount,
            bodyLineCount: group.lineCount,
            occurrenceCount: occurrences.length,
            occurrences: occurrences.slice(0, 12)
          },
          metadata: {
            confidence: "review-only",
            detector: "exact-acorn-token-fingerprint",
            automaticRefactoringAllowed: false
          }
        };
      });
    }
  },
  {
    id: "code-quality.code-metrics-coverage",
    specialist: "code-quality",
    evaluate(context) {
      const summary = analyzeProject(context).summary;
      const parserIncomplete = summary.parseSkippedFiles > 0 || summary.truncated;
      const scopeLimited = summary.unsupportedSourceFiles > 0;
      if (!parserIncomplete && !scopeLimited) return [];
      const reasons = [];
      if (summary.parseSkippedFiles) reasons.push(summary.parseSkippedFiles + " JavaScript file(s) could not be parsed");
      if (summary.unsupportedSourceFiles) reasons.push(summary.unsupportedSourceFiles + " source file(s) use syntax or languages outside this Acorn profile");
      if (summary.truncated) reasons.push("one or more analysis limits were reached");
      return [{
        id: parserIncomplete ? "CODE-METRICS-COVERAGE-PARTIAL" : "CODE-METRICS-SCOPE-LIMITED",
        title: parserIncomplete
          ? "Advanced code metrics have incomplete JavaScript analysis coverage"
          : "Advanced code metrics have a declared JavaScript-only scope",
        description: (parserIncomplete
          ? "AST-based metrics could not fully analyze the supported JavaScript scope: "
          : "AST-based metrics analyze standard JavaScript only; other source files are handled by their applicable specialists: ") +
          reasons.join("; ") + ".",
        severity: "info",
        classification: parserIncomplete ? "inconclusive" : "observation",
        location: ".",
        recommendation: parserIncomplete
          ? "Resolve JavaScript parse omissions or analysis limits and rerun before treating the JavaScript metrics as complete."
          : "Use the language-appropriate specialists for excluded source files. Add a TypeScript/JSX parser only when its coverage and regression fixtures are ready.",
        evidence: { summary, parserIncomplete, scopeLimited },
        metadata: {
          confidence: parserIncomplete ? "coverage-warning" : "scope-limitation",
          detector: "acorn-ast-code-metrics"
        }
      }];
    }
  },
  {
    id: "code-quality.code-metrics-summary",
    specialist: "code-quality",
    evaluate(context) {
      const analysis = analyzeProject(context);
      return [{
        id: "CODE-METRICS-SUMMARY",
        title: "Advanced source-code metrics collected",
        description: analysis.summary.functionsAnalyzed + " JavaScript function(s) analyzed across " +
          analysis.summary.filesAnalyzed + " file(s); " + analysis.summary.duplicateGroups +
          " exact duplicate function-body group(s) detected.",
        severity: "info",
        classification: "observation",
        location: ".",
        recommendation: "Treat complexity, duplication and maintainability signals as review guidance. They do not prove defects and do not authorize automatic refactoring.",
        evidence: { kind: "advanced-code-metrics-summary", summary: analysis.summary },
        metadata: { confidence: "measured-scope", detector: "acorn-ast-code-metrics" }
      }];
    }
  }
]);
