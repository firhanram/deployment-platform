import type { StepName } from "@dp/agent-api";

export interface FailedDeployment {
  readonly id: string;
  readonly site: { readonly name: string; readonly slug: string };
  readonly branch: string;
  readonly commit: string;
  readonly commitMessage: string;
  readonly failedStep: StepName | null;
  readonly failureReason: string | null;
  // Which version visitors see: an earlier one, none, or one that went live
  // after this failure, such as a later deployment or a rollback.
  readonly online: "previous" | "none" | "newer";
}

// The same names the dashboard shows on a deployment's steps.
const stepLabels: Record<StepName, string> = {
  clone: "Clone",
  build: "Build",
  start: "Start",
  healthCheck: "Health check",
};

// DESIGN.md's light tokens in hex, since email clients do not read oklch.
const color = {
  foreground: "#0a0a0a",
  muted: "#737373",
  border: "#e5e5e5",
  canvas: "#fafafa",
  card: "#ffffff",
  primary: "#171717",
  failed: "#e7000b",
};

const sans =
  "Geist, -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
const mono =
  "'Geist Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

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

const visitorsLine: Record<FailedDeployment["online"], string | null> = {
  previous: "The previous version is still online.",
  none: "The site is not online yet.",
  newer: null,
};

const detailRow = (label: string, value: string, first: boolean) =>
  `<tr>
<td class="label" width="96" valign="top" style="padding:${first ? 0 : 10}px 0 0;font-size:14px;line-height:20px;color:${color.muted}">${label}</td>
<td class="value" valign="top" style="padding:${first ? 0 : 10}px 0 0;font-size:14px;line-height:20px;color:${color.foreground};overflow-wrap:anywhere">${value}</td>
</tr>`;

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
  const visitors = visitorsLine[deployment.online];
  const url = deploymentUrl(dashboardHostname, deployment);
  const shortCommit = deployment.commit.slice(0, 7);
  const commitMessage = deployment.commitMessage.split("\n")[0]?.trim() ?? "";

  const details: Array<[string, string]> = [["Branch", deployment.branch]];
  if (deployment.commit !== "") {
    details.push([
      "Commit",
      commitMessage === "" ? shortCommit : `${shortCommit} ${commitMessage}`,
    ]);
  }

  const text = [
    `${site} was not deployed. ${title}.`,
    visitors === null ? reason : `${reason}\n${visitors}`,
    details.map(([label, value]) => `${label}: ${value}`).join("\n"),
    `Read the log on the deployment's page:\n${url}`,
  ].join("\n\n");

  const codeStyle = `font-family:${mono};font-size:13px`;
  const htmlDetails = [
    detailRow("Site", escapeHtml(site), true),
    ...(deployment.failedStep === null
      ? []
      : [
          detailRow(
            "Step",
            `<span style="color:${color.failed}">${stepLabels[deployment.failedStep]}</span>`,
            false,
          ),
        ]),
    detailRow(
      "Branch",
      `<span style="${codeStyle}">${escapeHtml(deployment.branch)}</span>`,
      false,
    ),
    ...(deployment.commit === ""
      ? []
      : [
          detailRow(
            "Commit",
            `<span style="${codeStyle}">${escapeHtml(shortCommit)}</span>${
              commitMessage === "" ? "" : ` ${escapeHtml(commitMessage)}`
            }`,
            false,
          ),
        ]),
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(`${title}: ${site}`)}</title>
<style>
@media only screen and (max-width: 480px) {
  .outer { padding: 16px 8px !important; }
  .section { padding-left: 16px !important; padding-right: 16px !important; }
  .heading { font-size: 20px !important; line-height: 28px !important; }
  .label, .value { display: block !important; width: auto !important; }
  .value { padding-top: 2px !important; }
  .button { display: block !important; text-align: center !important; }
}
</style>
</head>
<body style="margin:0;padding:0;background:${color.canvas};font-family:${sans};color:${color.foreground};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(reason)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${color.canvas}">
<tr><td class="outer" align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">
<tr><td style="padding:0 4px 16px;font-size:14px;line-height:20px;font-weight:600;color:${color.foreground}">Deployment Platform</td></tr>
<tr><td style="background:${color.card};border:1px solid ${color.border};border-radius:8px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td class="section" style="padding:24px">
<div style="font-size:13px;line-height:18px;font-weight:500;color:${color.failed}">&#10005; Failed</div>
<h1 class="heading" style="margin:8px 0 0;font-size:24px;line-height:32px;font-weight:600;color:${color.foreground}">${title}</h1>
<p style="margin:4px 0 0;font-size:14px;line-height:20px;color:${color.muted}">${escapeHtml(site)} was not deployed.${visitors === null ? "" : ` ${visitors}`}</p>
<div style="margin-top:20px;padding:12px 16px;background:${color.canvas};border:1px solid ${color.border};border-left:3px solid ${color.failed};border-radius:6px;font-size:14px;line-height:20px;color:${color.foreground};overflow-wrap:anywhere">${escapeHtml(reason)}</div>
</td></tr>
<tr><td class="section" style="padding:20px 24px;border-top:1px solid ${color.border}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${htmlDetails}
</table>
</td></tr>
<tr><td class="section" style="padding:20px 24px 24px;border-top:1px solid ${color.border}">
<a class="button" href="${escapeHtml(url)}" style="display:inline-block;padding:10px 16px;background:${color.primary};border-radius:6px;font-size:14px;line-height:20px;font-weight:500;color:#ffffff;text-decoration:none">View log</a>
</td></tr>
</table>
</td></tr>
<tr><td style="padding:16px 4px 0;font-size:12px;line-height:18px;color:${color.muted}">You get one email for each deployment that fails. If the button does not work, open <a href="${escapeHtml(url)}" style="color:${color.muted};word-break:break-all">${escapeHtml(url)}</a></td></tr>
</table>
</td></tr>
</table>
</body>
</html>
`;

  return { subject: `${title}: ${site}`, text: `${text}\n`, html };
};
