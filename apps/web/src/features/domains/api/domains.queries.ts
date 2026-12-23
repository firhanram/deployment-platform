import {
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { addressesBySite, type Domain, isSettling } from "../model/domain";
import {
  createAddress,
  createDomain,
  fetchDomains,
  removeDomain,
  retryDomain,
} from "./domains.api";

export const domainsQueryOptions = queryOptions({
  queryKey: ["domains"],
  queryFn: fetchDomains,
  // The agent checks domains every 30 seconds, so a domain being set up or
  // removed changes state without the owner doing anything.
  refetchInterval: (query) =>
    query.state.data && isSettling(query.state.data) ? 10_000 : false,
});

export const addressesQueryOptions = queryOptions({
  ...domainsQueryOptions,
  select: addressesBySite,
});

function useDomainMutation<Input>(
  mutationFn: (input: Input) => Promise<Domain>,
) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn,
    onSuccess: (domain) =>
      queryClient.setQueryData<Domain[]>(
        domainsQueryOptions.queryKey,
        (domains = []) => [
          ...domains.filter((other) => other.id !== domain.id),
          domain,
        ],
      ),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: domainsQueryOptions.queryKey,
      }),
  });
}

export const useCreateAddressMutation = () => useDomainMutation(createAddress);
export const useCreateDomainMutation = () => useDomainMutation(createDomain);
export const useRemoveDomainMutation = () => useDomainMutation(removeDomain);
export const useRetryDomainMutation = () => useDomainMutation(retryDomain);
