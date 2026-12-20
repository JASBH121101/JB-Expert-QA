import { getElements } from "../shared/context.js";

export const functionalRules = [
  {
    id: "functional.javascript-error",
    specialist: "functional",
    evaluate(context) {
      return getElements(context, "pageErrors").map((issue, index) => ({
        id: "FUNC-001-" + (index + 1),
        title: "Uncaught JavaScript error",
        description: String(issue.message ?? "A page-level JavaScript error occurred."),
        severity: "high",
        location: issue.url ?? null,
        evidence: issue,
        recommendation: "Inspect the browser error and fix the uncaught exception."
      }));
    }
  },
  {
    id: "functional.failed-request",
    specialist: "functional",
    evaluate(context) {
      return getElements(context, "failedRequests")
        .filter((issue) => !/ERR_ABORTED|ERR_BLOCKED_BY_CLIENT/i.test(String(issue.failureText ?? "")))
        .slice(0, 30)
        .map((issue, index) => {
          const failureText = String(issue.failureText ?? "Request failed");
          const resourceType = typeof issue.resourceType === "string" &&
            /^[a-z-]{1,32}$/iu.test(issue.resourceType) ? issue.resourceType.toLowerCase() : "unknown";
          const isCspBlock = /\\bcsp\\b|content security policy|blocked by content security policy/iu.test(failureText);
          return {
            id: "FUNC-002-" + (index + 1),
            title: isCspBlock ? "Resource blocked by Content Security Policy" : "Network request failed",
            description: (isCspBlock ? "Content Security Policy blocked a " : "A ") +
              resourceType + " resource request (" + failureText.slice(0, 100) + ").",
            severity: isCspBlock ? "low" : "medium",
            classification: isCspBlock ? "warning" : "failure",
            location: issue.url ?? null,
            evidence: { resourceType, failureText: failureText.slice(0, 160), policyBlocked: isCspBlock },
            recommendation: isCspBlock
              ? "Verify whether this resource is required. If it is required, update the site's CSP directives to allow only the exact trusted origin and resource type."
              : "Check the request URL, server availability, CORS policy, and network dependencies."
          };
        });
    }
  },
  {
    id: "functional.http-error",
    specialist: "functional",
    evaluate(context) {
      return getElements(context, "httpErrors")
        .filter((issue) => Number(issue.status) >= 400)
        .slice(0, 30)
        .map((issue, index) => ({
          id: "FUNC-003-" + (index + 1),
          title: "HTTP resource returned an error",
          description: "A resource returned HTTP " + Number(issue.status) + ".",
          severity: Number(issue.status) >= 500 ? "high" : "medium",
          location: issue.url ?? null,
          evidence: { status: Number(issue.status), resourceType: issue.resourceType },
          recommendation: "Verify the endpoint, resource path, server response, and deployment configuration."
        }));
    }
  }
];
