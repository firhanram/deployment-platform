import { request } from "@/lib/http";
import type { CreateSiteInput, Site } from "../model/site";

export const fetchSites = () => request<Site[]>("/sites");

export const deleteSite = (siteId: string) =>
  request<Site>(`/sites/${encodeURIComponent(siteId)}`, { method: "DELETE" });

export const createSite = (input: CreateSiteInput) =>
  request<Site>("/sites", { method: "POST", body: JSON.stringify(input) });
