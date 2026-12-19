import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const cliPath = fileURLToPath(new URL("../packages/expert-qa/cli/package-cli.js", import.meta.url));

function runCli(cwd, ...args) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 10000
  });
}

test("jb-qa ci installs a per-change workflow without overwriting project files", async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-ci-bootstrap-"));
  try {
    const installed = runCli(root, "ci");
    assert.equal(installed.status, 0, installed.stderr || installed.stdout);
    const workflowPath = join(root, ".github", "workflows", "jb-expert-qa.yml");
    const content = await readFile(workflowPath, "utf8");
    assert.match(content, /pull_request:/);
    assert.match(content, /push:/);
    assert.match(content, /jb-qa-security/);
    assert.match(content, /JB_QA_TARGET_URL/);

    const original = "name: User-owned workflow\n";
    await writeFile(workflowPath, original);
    const refused = runCli(root, "ci");
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, /does not overwrite|use --replace/i);
    assert.equal(await readFile(workflowPath, "utf8"), original);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("jb-qa ci requires explicit replacement and rejects unknown arguments", async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-ci-replace-"));
  try {
    const directory = join(root, ".github", "workflows");
    await mkdir(directory, { recursive: true });
    const workflowPath = join(directory, "jb-expert-qa.yml");
    await writeFile(workflowPath, "name: Existing\n");

    const unknown = runCli(root, "ci", "--force");
    assert.equal(unknown.status, 2);
    assert.equal(await readFile(workflowPath, "utf8"), "name: Existing\n");

    const replaced = runCli(root, "ci", "--replace");
    assert.equal(replaced.status, 0, replaced.stderr || replaced.stdout);
    const content = await readFile(workflowPath, "utf8");
    assert.match(content, /name: JB Expert QA/);
    assert.notEqual(content, "name: Existing\n");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
