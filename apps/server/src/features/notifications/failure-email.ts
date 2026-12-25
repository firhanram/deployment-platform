import type { StepName } from "@dp/agent-api";

export interface FailedDeployment {
  readonly id: string;
  readonly site: { readonly name: string; readonly slug: string };
  readonly branch: string;
  readonly commit: string;
  readonly commitMessage: string;
  readonly failedStep: StepName | null;
  readonly failureReason: string | null;
}

// The same names the dashboard shows on a deployment's steps.
const stepLabels: Record<StepName, string> = {
  clone: "Clone",
  build: "Build",
  start: "Start",
  healthCheck: "Health check",
};

const escapeHtml = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

export const deploymentUrl = (
  dashboardHostname: string,
  deployment: Pick<FailedDeployment, "id" | "site">,
) =>
  `https://${dashboardHostname}/sites/${encodeURIComponent(deployment.site.slug)}/deployments/${encodeURIComponent(deployment.id)}`;

export const failureEmail = (
  deployment: FailedDeployment,
  dashboardHostname: string,
) => {
  const site = oneLine(deployment.site.name);
  const title =
    deployment.failedStep === null
      ? "Deployment failed"
      : `${stepLabels[deployment.failedStep]} failed`;
  const reason = deployment.failureReason ?? "The agent gave no reason.";
  const url = deploymentUrl(dashboardHostname, deployment);

  const details: Array<[string, string]> = [["Branch", deployment.branch]];
  if (deployment.commit !== "") {
    const message = deployment.commitMessage.split("\n")[0]?.trim() ?? "";
    details.push([
      "Commit",
      message === ""
        ? deployment.commit.slice(0, 7)
        : `${deployment.commit.slice(0, 7)} ${message}`,
    ]);
  }

  const text = [
    `${site} was not deployed. ${title}.`,
    reason,
    details.map(([label, value]) => `${label}: ${value}`).join("\n"),
    `The log is on the deployment's page:\n${url}`,
  ].join("\n\n");

  const html = [
    `<p>${escapeHtml(site)} was not deployed. ${title}.</p>`,
    `<p>${escapeHtml(reason)}</p>`,
    `<p>${details
      .map(([label, value]) => `${label}: ${escapeHtml(value)}`)
      .join("<br>")}</p>`,
    `<p><a href="${escapeHtml(url)}">Open the deployment</a> to read its log.</p>`,
  ].join("\n");

  return { subject: `${title}: ${site}`, text: `${text}\n`, html };
};
