import { request } from "@/lib/http";
import type { CreateDomainInput, Domain } from "../model/domain";

export const fetchDomains = () => request<Domain[]>("/domains");

export const createAddress = (siteId: string) =>
  request<Domain>("/domains/address", {
    method: "POST",
    body: JSON.stringify({ siteId }),
  });

export const createDomain = (input: CreateDomainInput) =>
  request<Domain>("/domains", { method: "POST", body: JSON.stringify(input) });

export const removeDomain = (id: string) =>
  request<Domain>(`/domains/${encodeURIComponent(id)}`, { method: "DELETE" });

export const retryDomain = (id: string) =>
  request<Domain>(`/domains/${encodeURIComponent(id)}/retry`, {
    method: "POST",
  });
