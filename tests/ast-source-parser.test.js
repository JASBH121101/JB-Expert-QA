import test from "node:test";
import assert from "node:assert/strict";
import {
  parseSourceFile,
  SUPPORTED_MODULE_EXTENSIONS
} from "../src/adapters/ast/parse-source.js";

function file(path, extension, content) {
  return { path, extension, content };
}

test("Acorn parses standard JavaScript and returns bounded token line metadata", () => {
  const parsed = parseSourceFile(file(
    "src/module.js",
    ".js",
    "export function decide(value) {\n  if (value) return true;\n  return false;\n}"
  ), { includeTokens: true, maxTokens: 200 });

  assert.equal(parsed.parser, "Acorn");
  assert.equal(parsed.ast.type, "Program");
  assert.equal(parsed.tokens.truncated, false);
  assert.ok(parsed.tokens.tokens.some(token => token.line === 2));
});

test("Babel ESTree parses TypeScript type declarations and type-only imports", () => {
  const parsed = parseSourceFile(file(
    "src/widget.ts",
    ".ts",
    [
      'import type { WidgetProps } from "./types.js";',
      "export interface State { ready: boolean }",
      "export type Handler<T> = (value: T) => T;",
      "export function build(props: WidgetProps): State {",
      "  return { ready: Boolean(props) };",
      "}"
    ].join("\n"),
  ), { includeTokens: true, maxTokens: 300 });

  assert.equal(parsed.parser, "Babel");
  assert.equal(parsed.ast.type, "Program");
  assert.ok(parsed.ast.body.some(node => node.declaration?.type === "TSInterfaceDeclaration"));
  assert.ok(parsed.ast.body.some(node => node.declaration?.type === "TSTypeAliasDeclaration"));
  assert.ok(parsed.tokens.tokens.some(token => token.label === "export"));
});

test("Babel ESTree parses React TSX including JSX attribute and child expressions", () => {
  const parsed = parseSourceFile(file(
    "src/StatusCard.tsx",
    ".tsx",
    [
      "type Props = { title: string; enabled: boolean };",
      "export function StatusCard(props: Props) {",
      "  return <section aria-label={props.title}>",
      "    {props.enabled ? <h1>{props.title}</h1> : <span>Disabled</span>}",
      "  </section>;",
      "}"
    ].join("\n")
  ), { includeTokens: true, maxTokens: 500 });

  assert.equal(parsed.parser, "Babel");
  assert.equal(parsed.ast.type, "Program");
  assert.ok(parsed.ast.body.some(node => node.declaration?.type === "FunctionDeclaration"));
  assert.ok(parsed.tokens.tokens.some(token => token.label === "jsxTagStart"));
  assert.equal(parsed.tokens.truncated, false);
});

test("Babel parser accepts JSX and modern TypeScript module extensions", () => {
  for (const extension of [".jsx", ".mts", ".cts"]) {
    const source = extension === ".jsx"
      ? "export const Panel = () => <main>Ready</main>;"
      : "export const answer: number = 42;";
    const parsed = parseSourceFile(file("src/example" + extension, extension, source));
    assert.equal(parsed.parser, "Babel", extension);
    assert.equal(parsed.ast.type, "Program", extension);
  }
});

test("module parser support is explicit and rejects framework component containers", () => {
  assert.deepEqual(SUPPORTED_MODULE_EXTENSIONS, [
    ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".mts", ".cts"
  ]);
  assert.throws(
    () => parseSourceFile(file("src/App.vue", ".vue", "<template><div /></template>")),
    /Unsupported source extension/
  );
  assert.throws(
    () => parseSourceFile(file("src/App.svelte", ".svelte", "<div />")),
    /Unsupported source extension/
  );
});

test("Babel token collection reports its bound as truncated instead of silently passing", () => {
  const parsed = parseSourceFile(file(
    "src/Bounded.tsx",
    ".tsx",
    "export function Component() { return <div>bounded</div>; }"
  ), { includeTokens: true, maxTokens: 3 });

  assert.equal(parsed.tokens.truncated, true);
  assert.equal(parsed.tokens.tokens.length, 3);
});
test("falls back to Babel for React JSX stored in a .js file", () => {
  const parsed = parseSourceFile(file(
    "src/LegacyWidget.js",
    ".js",
    [
      'import React from "react";',
      "export default function LegacyWidget(props) {",
      "  return <article aria-label={props.title}>{props.title}</article>;",
      "}"
    ].join("\n"),
  ), { includeTokens: true });

  assert.equal(parsed.parser, "Babel (JSX fallback)");
  assert.ok(parsed.ast.body.some(node => node.declaration?.type === "FunctionDeclaration"));
  assert.ok(parsed.tokens.tokens.some(token => token.label === "jsxTagStart"));
});
