import { useState } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useRollBackMutation } from "../api/deployments.queries";
import {
  commitLabel,
  type Deployment,
  deploymentSource,
} from "../model/deployment";

export function RollBackButton({
  deployment,
  live,
  disabled,
}: {
  deployment: Deployment;
  live: Deployment | undefined;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rollBack = useRollBackMutation();
  const commit = commitLabel(deployment);

  return (
    <>
      <Button
        variant="outline"
        aria-label={`Roll back to ${commit}`}
        disabled={disabled}
        onClick={() => {
          rollBack.reset();
          setOpen(true);
        }}
      >
        Roll back
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent className="max-w-[calc(100%-2rem)] gap-4 rounded-xl border p-6 ring-0 data-[size=default]:max-w-[440px] data-[size=default]:sm:max-w-[440px]">
          <div className="space-y-2">
            <AlertDialogTitle>Roll back to {commit}?</AlertDialogTitle>
            <AlertDialogDescription className="text-foreground">
              “{deploymentSource(deployment)}” goes live again without a new
              build.{" "}
              {live
                ? `${commitLabel(live)} stops serving visitors.`
                : "The current version stops serving visitors."}
            </AlertDialogDescription>
            {rollBack.error && (
              <p role="alert" className="text-destructive text-sm">
                {rollBack.error.message}
              </p>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              disabled={rollBack.isPending}
              onClick={() =>
                rollBack.mutate(deployment.id, {
                  onSuccess: () => setOpen(false),
                })
              }
            >
              Roll back
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
