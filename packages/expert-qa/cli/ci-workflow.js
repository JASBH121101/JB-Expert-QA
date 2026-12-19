import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

export class CiWorkflowInstallError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "CiWorkflowInstallError";
    this.code = code;
  }
}

/**
 * Installs the opt-in per-change project audit workflow without overwriting
 * a project-owned workflow unless the caller explicitly requests replacement.
 */
export async function installProjectCiWorkflow({ cwd, templatePath, replace = false } = {}) {
  if (typeof cwd !== "string" || !cwd.trim()) {
    throw new CiWorkflowInstallError("INVALID_WORKING_DIRECTORY", "cwd must be a non-empty directory path");
  }
  if (typeof templatePath !== "string" || !templatePath.trim()) {
    throw new CiWorkflowInstallError("INVALID_TEMPLATE_PATH", "templatePath must be a non-empty file path");
  }
  if (typeof replace !== "boolean") {
    throw new CiWorkflowInstallError("INVALID_REPLACE_FLAG", "replace must be boolean");
  }

  const destination = resolve(cwd, ".github", "workflows", "jb-expert-qa.yml");
  if (!replace) {
    try {
      await access(destination);
      throw new CiWorkflowInstallError(
        "WORKFLOW_ALREADY_EXISTS",
        "A workflow already exists at " + destination + "; inspect it and request replacement explicitly."
      );
    } catch (error) {
      if (error instanceof CiWorkflowInstallError) throw error;
      if (error?.code !== "ENOENT") {
        throw new CiWorkflowInstallError("WORKFLOW_ACCESS_FAILED", "the existing workflow could not be inspected");
      }
    }
  }

  let workflow;
  try {
    workflow = await readFile(resolve(templatePath), "utf8");
  } catch {
    throw new CiWorkflowInstallError("WORKFLOW_TEMPLATE_UNAVAILABLE", "the bundled project audit workflow template could not be read");
  }
  if (!workflow.trim() || !workflow.includes("pull_request:") || !workflow.includes("push:")) {
    throw new CiWorkflowInstallError("WORKFLOW_TEMPLATE_INVALID", "the bundled workflow template is incomplete");
  }

  await mkdir(dirname(destination), { recursive: true });
  try {
    await writeFile(destination, workflow, {
      encoding: "utf8",
      flag: replace ? "w" : "wx"
    });
  } catch (error) {
    if (error?.code === "EEXIST") {
      throw new CiWorkflowInstallError(
        "WORKFLOW_ALREADY_EXISTS",
        "A workflow already exists at " + destination + "; inspect it and request replacement explicitly."
      );
    }
    throw new CiWorkflowInstallError("WORKFLOW_WRITE_FAILED", "the project audit workflow could not be installed");
  }
  return destination;
}
