import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  parseVisualQaCliArgs,
  runVisualQaCli
} from "../src/visual-qa-cli.js";

test("visual QA CLI defaults to full light/dark certification", () => {
  const parsed = parseVisualQaCliArgs(["https://perfumeria-jb.pages.dev/"]);
  assert.equal(parsed.profile, "full");
  assert.deepEqual(parsed.themes, ["light", "dark"]);
  assert.equal(parsed.timeout, 30000);
  assert.equal(parsed.baselineDir, null);
  assert.equal(parsed.baselineApprovalPath, null);
  assert.equal(parsed.captureDir, null);
  assert.equal(parsed.requirePass, false);
  assert.equal(parsed.runAxe, true);
  assert.equal(parsed.interactionExploration, true);
});

test("visual QA CLI validates profiles, themes, timeout and independent evidence paths", () => {
  assert.throws(() => parseVisualQaCliArgs([]), /Usage:/u);
  assert.throws(() => parseVisualQaCliArgs(["https://example.test/", "--profile=fast"]), /quick, standard or full/u);
  assert.throws(() => parseVisualQaCliArgs(["https://example.test/", "--profile=standard", "--themes=light,dark"]), /requires --profile=full/u);
  assert.throws(() => parseVisualQaCliArgs(["https://example.test/", "--themes=light,light"]), /without duplicates/u);
  assert.throws(() => parseVisualQaCliArgs(["https://example.test/", "--timeout=900"]), /between 1000 and 30000/u);
  assert.throws(() => parseVisualQaCliArgs([
    "https://example.test/", "--baseline-dir=/tmp/visual", "--capture-dir=/tmp/visual"
  ]), /separate from the approved/u);
  assert.throws(() => parseVisualQaCliArgs(["https://example.test/", "--unknown"]), /Unsupported option/u);
});

test("visual QA CLI loads profile/review wrappers, captures candidates and writes bounded JSON", async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-visual-cli-"));
  const profilePath = join(root, "design-profile.json");
  const reviewPath = join(root, "design-review.json");
  const baselineApprovalPath = join(root, "baseline-approval.json");
  const baselineDir = join(root, "baseline-candidates");
  const outputPath = join(root, "reports", "visual-qa.json");
  const captureDir = join(root, "capture-candidates");
  const profile = {
    id: "maison-jb-cli-profile",
    brandName: "MAISON JB",
    referenceId: "provisional-reference",
    referenceApproved: false,
    colorTokens: [
      { name: "--dark", value: "#5A0D1C" },
      { name: "--gold", value: "#D4AF37" }
    ],
    typography: {
      fontFamilies: ["Playfair Display", "Montserrat"],
      minimumBodyFontPx: 14,
      minimumHeadingFontPx: 22,
      minimumSubheadingFontPx: 16,
      allowedWeights: [400, 500, 600, 700]
    },
    photography: {
      minimumNaturalWidth: 900,
      minimumNaturalHeight: 700,
      maximumUpscaleRatio: 1.5
    }
  };
  const review = {
    reviewId: "maison-jb-review-cli",
    reviewer: "reviewer",
    reviewedAt: "2026-12-20T18:00:00.000Z",
    approved: true,
    checklist: {
      brandIdentity: true,
      photographyArtDirection: true,
      composition: true,
      aestheticCoherence: true
    }
  };
  await writeFile(profilePath, JSON.stringify({ designProfile: profile }), "utf8");
  const baselineApproval = {
    approved: false,
    referenceId: "maison-jb-candidate-baseline-v1",
    sourceRunId: 50663951697,
    sourceCommit: "42f819a08e21151d4dd899e8a17c74f5ec26dc2d",
    capturedAt: "2026-12-20T18:44:28.454Z"
  };
  await writeFile(reviewPath, JSON.stringify({ designReview: review }), "utf8");
  await writeFile(baselineApprovalPath, JSON.stringify({ baselineApproval }), "utf8");
  let received;
  try {
    const result = await runVisualQaCli([
      "https://perfumeria-jb.pages.dev/",
      "--profile=full",
      "--baseline-dir=" + baselineDir,
      "--baseline-approval=" + baselineApprovalPath,
      "--design-profile=" + profilePath,
      "--design-review=" + reviewPath,
      "--capture-dir=" + captureDir,
      "--output=" + outputPath,
      "--require-pass"
    ], {
      adapterFactory: () => ({
        run: async (command) => {
          received = command;
          return {
            visualCertification: { status: "PENDING", certifiedLevels: 3, levels: [{ status: "PENDING" }] },
            designIntelligence: { status: "PENDING" },
            baselineApproval: command.baselineApproval,
            screenshotEvidence: { status: "retained", retainedCount: 32 },
            summary: { screenshotsCaptured: 32, visualComparisons: 32, visualFailures: 0 },
            matrix: { totalResults: 32 },
            viewports: [],
            findings: []
          };
        }
      })
    });
    assert.equal(received.url, "https://perfumeria-jb.pages.dev/");
    assert.equal(received.profile, "full");
    assert.deepEqual(received.themes, ["light", "dark"]);
    assert.equal(received.baselineDir, baselineDir);
    assert.equal(received.baselineApproval.approved, false);
    assert.equal(received.baselineApproval.sourceRunId, 50663951697);
    assert.equal(received.captureDir, captureDir);
    assert.equal(received.updateBaselines, false);
    assert.equal(received.designProfile.id, profile.id);
    assert.equal(received.designReview.checklist.aestheticCoherence, true);
    assert.equal(result.exitCode, 2);
    assert.match(result.stdout, /Certification: PENDING/u);
    const written = JSON.parse(await readFile(outputPath, "utf8"));
    assert.equal(written.schema, "jb.visual-qa-cli-report/v1");
    assert.equal(written.baselinePolicy, "READ_ONLY_NO_WRITES");
    assert.equal(written.screenshotEvidence.retainedCount, 32);
    assert.equal(written.baselineApproval.approved, false);
    assert.equal(written.visualCertification.status, "PENDING");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("visual QA CLI returns failure when any level fails and keeps pending allowed by default", async () => {
  const adapterFactory = () => ({
    run: async () => ({
      visualCertification: { status: "FAIL", certifiedLevels: 2, levels: [] },
      summary: {},
      matrix: {},
      viewports: [],
      findings: []
    })
  });
  const failed = await runVisualQaCli(["https://example.test/", "--profile=quick"], { adapterFactory });
  assert.equal(failed.exitCode, 1);

  const pending = await runVisualQaCli(["https://example.test/", "--profile=quick"], {
    adapterFactory: () => ({
      run: async () => ({
        visualCertification: { status: "PENDING", certifiedLevels: 2, levels: [] },
        summary: {},
        matrix: {},
        viewports: [],
        findings: []
      })
    })
  });
  assert.equal(pending.exitCode, 0);
});

test("visual QA CLI help does not initialize or execute the browser adapter", async () => {
  let factoryCalls = 0;
  const result = await runVisualQaCli(["--help"], {
    adapterFactory: () => {
      factoryCalls += 1;
      throw new Error("must not initialize");
    }
  });
  assert.equal(result.exitCode, 0);
  assert.match(result.stdout, /jb-qa-visual/u);
  assert.equal(factoryCalls, 0);
});
