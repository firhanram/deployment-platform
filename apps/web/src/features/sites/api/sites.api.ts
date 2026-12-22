import { request } from "@/lib/http";
import type { CreateSiteInput, Site } from "../model/site";

export const fetchSites = () => request<Site[]>("/sites");

export const createSite = (input: CreateSiteInput) =>
  request<Site>("/sites", { method: "POST", body: JSON.stringify(input) });
