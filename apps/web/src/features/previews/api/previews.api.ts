import type { Deployment } from "@/features/deployments/model/deployment";
import { request } from "@/lib/http";

const previewPath = (deploymentId: string) =>
  `/deployments/${encodeURIComponent(deploymentId)}/preview`;

export const previewImageUrl = (deploymentId: string) =>
  `/api${previewPath(deploymentId)}`;

export const retryPreview = (deploymentId: string) =>
  request<Deployment>(previewPath(deploymentId), { method: "POST" });
