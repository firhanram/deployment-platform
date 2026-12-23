import { request } from "@/lib/http";
import type { Domain } from "../model/domain";

export const fetchDomains = () => request<Domain[]>("/domains");

export const createAddress = (siteId: string) =>
  request<Domain>("/domains/address", {
    method: "POST",
    body: JSON.stringify({ siteId }),
  });
