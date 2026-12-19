import { parse as parseAcorn, tokenizer as tokenizeAcorn } from "acorn";
import { parse as parseBabel } from "@babel/parser";

export const JAVASCRIPT_MODULE_EXTENSIONS = Object.freeze([".js", ".mjs", ".cjs"]);
export const BABEL_MODULE_EXTENSIONS = Object.freeze([".jsx", ".ts", ".tsx", ".mts", ".cts"]);
export const SUPPORTED_MODULE_EXTENSIONS = Object.freeze([
  ...JAVASCRIPT_MODULE_EXTENSIONS,
  ...BABEL_MODULE_EXTENSIONS
]);

const ACORN_EXTENSIONS = new Set(JAVASCRIPT_MODULE_EXTENSIONS);
const BABEL_EXTENSIONS = new Set(BABEL_MODULE_EXTENSIONS);

function extensionOf(file) {
  const extension = typeof file?.extension === "string"
    ? file.extension.toLowerCase()
    : "";
  if (extension) return extension;
  if (typeof file?.path !== "string") return "";
  const dot = file.path.lastIndexOf(".");
  return dot < 0 ? "" : file.path.slice(dot).toLowerCase();
}

function parseAcornFile(source) {
  const common = { ecmaVersion: "latest", locations: true, allowHashBang: true };
  try {
    return parseAcorn(source, { ...common, sourceType: "module" });
  } catch (moduleError) {
    try {
      return parseAcorn(source, {
        ...common,
        sourceType: "script",
        allowReturnOutsideFunction: true
      });
    } catch {
      throw moduleError;
    }
  }
}

function babelPlugins(extension, filePath) {
  const isTypeScript = [".ts", ".tsx", ".mts", ".cts"].includes(extension);
  const isTsx = extension === ".tsx";
  const plugins = ["estree"];
  if (isTypeScript) {
    plugins.push(["typescript", {
      ...(typeof filePath === "string" && /\.d\.(?:ts|mts|cts)$/i.test(filePath)
        ? { dts: true }
        : {})
    }]);
  }
  // Babel 8 removed the TypeScript plugin's isTSX option. JSX parsing is
  // enabled by the dedicated JSX parser plugin alongside TypeScript.
  if (extension === ".jsx" || isTsx) plugins.push("jsx");
  return plugins;
}

function parseBabelFile(source, extension, filePath, includeTokens) {
  const parsed = parseBabel(source, {
    sourceType: "unambiguous",
    allowAwaitOutsideFunction: true,
    allowReturnOutsideFunction: true,
    plugins: babelPlugins(extension, filePath),
    ...(includeTokens ? { tokens: true } : {})
  });
  return {
    ast: parsed.program ?? parsed,
    tokens: parsed.tokens ?? null
  };
}

function tokenLabel(token) {
  const type = token?.type;
  if (typeof type?.label === "string") return type.label;
  if (typeof type?.keyword === "string") return type.keyword;
  if (typeof type === "string") return type;
  return "unknown";
}

function tokenValue(token) {
  if (token?.value === undefined) return "";
  if (typeof token.value === "string" || typeof token.value === "number" ||
      typeof token.value === "boolean") return String(token.value);
  try { return JSON.stringify(token.value); } catch { return "[value]"; }
}

function normalizeTokens(tokens, maximum) {
  const normalized = [];
  for (const token of tokens ?? []) {
    const label = tokenLabel(token);
    if (label === "eof" || label === "EOF" || label.startsWith("Comment")) continue;
    if (normalized.length >= maximum) return { tokens: normalized, truncated: true };
    normalized.push({
      label,
      value: tokenValue(token),
      start: token.start,
      end: token.end,
      line: token.loc?.start?.line ?? token.loc?.startLine ?? 1
    });
  }
  return { tokens: normalized, truncated: false };
}

function tokenizeAcornSource(source, maximum) {
  const input = tokenizeAcorn(source, {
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
      line: token.loc?.start?.line ?? 1
    });
  }
  return { tokens, truncated: false };
}

/**
 * Parse a source file using Acorn for standard JavaScript and Babel's ESTree
 * compatibility mode for TypeScript, TSX and JSX. No project code is executed.
 */
export function parseSourceFile(file, { includeTokens = false, maxTokens = 120000 } = {}) {
  if (!file || typeof file.content !== "string") {
    throw new TypeError("Source parsing requires a file with string content");
  }
  const extension = extensionOf(file);
  if (ACORN_EXTENSIONS.has(extension)) {
    try {
      const ast = parseAcornFile(file.content);
      return {
        ast,
        parser: "Acorn",
        tokens: includeTokens ? tokenizeAcornSource(file.content, maxTokens) : null
      };
    } catch (acornError) {
      try {
        // Some React repositories keep JSX in .js files. Preserve Acorn as the
        // default parser and use Babel only as a syntax-specific fallback.
        const parsed = parseBabelFile(file.content, ".jsx", file.path, includeTokens);
        return {
          ast: parsed.ast,
          parser: "Babel (JSX fallback)",
          tokens: includeTokens ? normalizeTokens(parsed.tokens, maxTokens) : null
        };
      } catch {
        throw acornError;
      }
    }
  }
  if (BABEL_EXTENSIONS.has(extension)) {
    const parsed = parseBabelFile(file.content, extension, file.path, includeTokens);
    return {
      ast: parsed.ast,
      parser: "Babel",
      tokens: includeTokens ? normalizeTokens(parsed.tokens, maxTokens) : null
    };
  }
  throw new TypeError("Unsupported source extension for AST parsing: " + (extension || "[none]"));
}
