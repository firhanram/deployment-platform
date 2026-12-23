import { queryOptions } from "@tanstack/react-query";
import { fetchRepositories } from "./repositories.api";

export const repositoriesQueryOptions = queryOptions({
  queryKey: ["repositories"],
  queryFn: fetchRepositories,
  staleTime: 60_000,
  retry: false,
});
