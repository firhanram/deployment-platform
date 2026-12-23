import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useRemoveDomainMutation } from "../api/domains.queries";
import type { Domain } from "../model/domain";

export function RemoveDomainDialog({
  domain,
  siteName,
  siteAddress,
  onOpenChange,
}: {
  domain: Domain | undefined;
  siteName: string;
  siteAddress: string;
  onOpenChange: (open: boolean) => void;
}) {
  const remove = useRemoveDomainMutation();

  const changeOpen = (open: boolean) => {
    if (!open) remove.reset();
    onOpenChange(open);
  };

  return (
    <AlertDialog open={domain !== undefined} onOpenChange={changeOpen}>
      <AlertDialogContent className="gap-5 p-6 data-[size=default]:sm:max-w-[440px]">
        <div className="space-y-3">
          <AlertDialogTitle>Remove {domain?.hostname}?</AlertDialogTitle>
          <AlertDialogDescription className="text-foreground">
            Links to it will stop working. Afterwards you can delete its DNS
            record. {siteName} stays online at {siteAddress}.
          </AlertDialogDescription>
          {remove.error && (
            <p role="alert" className="text-destructive text-sm">
              {remove.error.message}
            </p>
          )}
        </div>
        <div className="flex justify-end gap-2">
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button
            variant="outline"
            className="text-destructive hover:text-destructive"
            disabled={remove.isPending}
            onClick={() =>
              domain &&
              remove.mutate(domain.id, { onSuccess: () => changeOpen(false) })
            }
          >
            Remove
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
