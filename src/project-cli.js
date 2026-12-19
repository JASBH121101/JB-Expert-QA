#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { auditProject } from "./adapters/filesystem/audit-project.js";
import { formatReport } from "./reporters/index.js";

function auditPassed(report) {
  const scope = report?.analysisScope;
  const coverageIncomplete = Boolean(scope && (
    scope.complete === false ||
    ["partial", "insufficient-source"].includes(scope.assessmentStatus) ||
    scope.deadCodeAnalysis?.status === "partial" ||
    scope.codeMetrics?.status === "partial" ||
    scope.changeImpact?.status === "partial"
  ));
  return report?.scoring?.passed === true && !coverageIncomplete;
}

const [projectPath = ".", ...args] = process.argv.slice(2);
try {
  const options = new Map();
  const supportedOptions = ["--config=", "--format=", "--output=", "--changed-file="];

  for (const arg of args) {
    const prefix = supportedOptions.find((item) => arg.startsWith(item));
    if (!prefix) {
      throw new TypeError("Unknown project audit option: " + arg);
    }
    const name = prefix.slice(0, -1);
    const value = arg.slice(prefix.length);
    if (!value.trim()) {
      throw new TypeError(name + " requires a non-empty value");
    }
    if (name === "--changed-file") {
      const changed = options.get(name) ?? [];
      changed.push(value);
      options.set(name, changed);
    } else {
      if (options.has(name)) {
        throw new TypeError("Project audit option may only be supplied once: " + name);
      }
      options.set(name, value);
    }
  }

  const format = options.get("--format") || "json";
  const outputPath = options.get("--output") || null;
  const configPath = options.get("--config") || null;
  let config;

  if (configPath !== null) {
    const absoluteConfigPath = resolve(configPath);
    let rawConfig;
    try {
      rawConfig = await readFile(absoluteConfigPath, "utf8");
    } catch (error) {
      throw new Error("Unable to read project config " + absoluteConfigPath + ": " +
        (error instanceof Error ? error.message : String(error)));
    }
    try {
      config = JSON.parse(rawConfig);
    } catch (error) {
      throw new Error("Project config is not valid JSON: " +
        (error instanceof Error ? error.message : String(error)));
    }
  }

  const report = await auditProject(projectPath, {
    ...(config === undefined ? {} : { config }),
    changedFiles: options.get("--changed-file") ?? []
  });
  const rendered = formatReport(report, format);
  if (outputPath) {
    const absoluteOutputPath = resolve(outputPath);
    await mkdir(dirname(absoluteOutputPath), { recursive: true });
    await writeFile(absoluteOutputPath, rendered + "\n", "utf8");
    console.log("Project audit report saved to " + absoluteOutputPath);
  } else {
    console.log(rendered);
  }
  if (!auditPassed(report)) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
