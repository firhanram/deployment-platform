import { request } from "@/lib/http";
import type { SiteUsage } from "../model/usage";

export const fetchUsage = () => request<SiteUsage[]>("/usage");
