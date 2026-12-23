import { Button } from "@/components/ui/button";
import { useCreateAddressMutation } from "../api/domains.queries";
import type { Domain } from "../model/domain";

export function AddressFailure({
  address,
  siteName,
}: {
  address: Domain;
  siteName: string;
}) {
  const retry = useCreateAddressMutation();

  return (
    <div className="flex flex-col items-start gap-3.5 text-sm">
      <p role="alert" className="text-destructive">
        {retry.error?.message ?? address.failureReason}
      </p>
      <Button
        variant="outline"
        size="lg"
        aria-label={`Try again to create the address of ${siteName}`}
        disabled={retry.isPending}
        onClick={() => retry.mutate(address.siteId)}
      >
        Try again
      </Button>
    </div>
  );
}
