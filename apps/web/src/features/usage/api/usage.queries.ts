import { queryOptions } from "@tanstack/react-query";
import { fetchUsage } from "./usage.api";

export const usageQueryOptions = queryOptions({
  queryKey: ["usage"],
  queryFn: fetchUsage,
  refetchInterval: 60_000,
});
