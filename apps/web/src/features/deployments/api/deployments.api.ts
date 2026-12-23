import { request } from "@/lib/http";
import type { Deployment } from "../model/deployment";

export const fetchLatestDeployments = () =>
  request<Deployment[]>("/deployments/latest");

export const fetchSiteDeployments = (siteId: string) =>
  request<Deployment[]>(`/deployments?siteId=${encodeURIComponent(siteId)}`);

export const createDeployment = (siteId: string) =>
  request<Deployment>("/deployments", {
    method: "POST",
    body: JSON.stringify({ siteId }),
  });

export const rollBackToDeployment = (deploymentId: string) =>
  request<Deployment>(
    `/deployments/${encodeURIComponent(deploymentId)}/rollback`,
    { method: "POST" },
  );
