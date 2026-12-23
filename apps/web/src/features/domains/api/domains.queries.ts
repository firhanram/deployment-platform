import {
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { addressesBySite, type Domain } from "../model/domain";
import { createAddress, fetchDomains } from "./domains.api";

export const domainsQueryOptions = queryOptions({
  queryKey: ["domains"],
  queryFn: fetchDomains,
});

export const addressesQueryOptions = queryOptions({
  ...domainsQueryOptions,
  select: addressesBySite,
});

export function useCreateAddressMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: createAddress,
    onSuccess: (address) =>
      queryClient.setQueryData<Domain[]>(
        domainsQueryOptions.queryKey,
        (domains = []) => [
          ...domains.filter((other) => other.id !== address.id),
          address,
        ],
      ),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: domainsQueryOptions.queryKey,
      }),
  });
}
