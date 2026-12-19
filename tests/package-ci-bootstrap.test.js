import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { installProjectCiWorkflow, CiWorkflowInstallError } from "../packages/expert-qa/cli/ci-workflow.js";

const packageRoot = resolve(fileURLToPath(new URL("../packages/expert-qa", import.meta.url)));
const templatePath = join(packageRoot, "templates", "ci", "jb-expert-qa.yml");

test("CI workflow installer creates a push and pull-request audit without overwriting files", async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-ci-bootstrap-"));
  try {
    const installedPath = await installProjectCiWorkflow({ cwd: root, templatePath });
    assert.equal(installedPath, join(root, ".github", "workflows", "jb-expert-qa.yml"));
    const content = await readFile(installedPath, "utf8");
    assert.match(content, /pull_request:/);
    assert.match(content, /push:/);
    assert.match(content, /JASBH121101\\/JB-Expert-QA\\/\.github\\/workflows\\/consumer-project-audit\.yml@main/);
    assert.match(content, /JB_QA_NODE_VERSION/);

    const reusableWorkflow = await readFile(resolve(packageRoot, "../../.github/workflows/consumer-project-audit.yml"), "utf8");
    assert.match(reusableWorkflow, /workflow_call:/);
    assert.ok(reusableWorkflow.includes("security-cli.js"));
    assert.ok(reusableWorkflow.includes("database-cli.js"));
    assert.ok(reusableWorkflow.includes("permissions:\\n  contents: read"));
    assert.ok(reusableWorkflow.includes("persist-credentials: false"));

    const original = "name: User-owned workflow\n";
    await writeFile(installedPath, original);
    await assert.rejects(
      installProjectCiWorkflow({ cwd: root, templatePath }),
      (error) => error instanceof CiWorkflowInstallError && error.code === "WORKFLOW_ALREADY_EXISTS"
    );
    assert.equal(await readFile(installedPath, "utf8"), original);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("CI workflow installer replaces only when explicitly requested", async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-ci-replace-"));
  try {
    const directory = join(root, ".github", "workflows");
    await mkdir(directory, { recursive: true });
    const destination = join(directory, "jb-expert-qa.yml");
    await writeFile(destination, "name: Existing\n");

    await installProjectCiWorkflow({ cwd: root, templatePath, replace: true });
    const content = await readFile(destination, "utf8");
    assert.match(content, /name: JB Expert QA/);
    assert.notEqual(content, "name: Existing\n");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("CI workflow installer rejects invalid inputs and missing templates", async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-ci-invalid-"));
  try {
    await assert.rejects(
      installProjectCiWorkflow({ cwd: "", templatePath }),
      (error) => error.code === "INVALID_WORKING_DIRECTORY"
    );
    await assert.rejects(
      installProjectCiWorkflow({ cwd: root, templatePath: "" }),
      (error) => error.code === "INVALID_TEMPLATE_PATH"
    );
    await assert.rejects(
      installProjectCiWorkflow({ cwd: root, templatePath: join(root, "missing.yml") }),
      (error) => error.code === "WORKFLOW_TEMPLATE_UNAVAILABLE"
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
