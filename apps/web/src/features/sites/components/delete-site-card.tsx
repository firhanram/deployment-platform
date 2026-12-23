import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDeleteSiteMutation } from "../api/sites.queries";
import { confirmsDeletion, type Site } from "../model/site";

const destructiveButton = "text-destructive hover:text-destructive";

export function DeleteSiteCard({ site }: { site: Site }) {
  const navigate = useNavigate();
  const deletion = useDeleteSiteMutation();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const confirmed = confirmsDeletion(typed, site);

  const requestDeletion = () =>
    deletion.mutate(site.id, { onSuccess: () => navigate({ to: "/" }) });

  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setTyped("");
      deletion.reset();
    }
  };

  return (
    <section
      aria-labelledby="delete-site-heading"
      className="overflow-hidden rounded-lg border bg-card"
    >
      <div className="space-y-4 p-5">
        <div className="space-y-1">
          <h2 id="delete-site-heading" className="font-medium text-base">
            Delete site
          </h2>
          <p className="text-muted-foreground text-sm">
            This removes the site, its address and all deployments. The GitHub
            repository is not affected.
          </p>
        </div>
        {site.deletion === "failed" && (
          <p
            role="alert"
            className="whitespace-pre-wrap break-words text-destructive text-sm"
          >
            The site could not be deleted. {site.deletionFailure}
          </p>
        )}
        {!open && deletion.error && (
          <p role="alert" className="text-destructive text-sm">
            {deletion.error.message}
          </p>
        )}
      </div>
      <footer className="flex flex-wrap items-center gap-2 border-t bg-canvas px-5 py-3">
        <p aria-live="polite" className="flex-1 text-muted-foreground text-sm">
          {site.deletion === "removing"
            ? "Deleting. The site disappears once the agent has removed it."
            : site.deletion === "failed"
              ? "Try again to finish deleting it."
              : "This cannot be undone."}
        </p>
        {site.deletion === "failed" ? (
          <Button
            variant="outline"
            className={destructiveButton}
            disabled={deletion.isPending}
            onClick={requestDeletion}
          >
            Try again
          </Button>
        ) : (
          <AlertDialog open={open} onOpenChange={changeOpen}>
            <AlertDialogTrigger
              disabled={site.deletion === "removing"}
              render={
                <Button variant="outline" className={destructiveButton} />
              }
            >
              Delete site
            </AlertDialogTrigger>
            <AlertDialogContent>
              <form
                noValidate
                className="grid gap-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (confirmed) requestDeletion();
                }}
              >
                <div className="space-y-2">
                  <AlertDialogTitle>Delete {site.name}?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Its address stops working immediately. Its deployments are
                    removed.
                  </AlertDialogDescription>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="confirm-site-name">
                    Type {site.name} to confirm
                  </Label>
                  <Input
                    id="confirm-site-name"
                    value={typed}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => setTyped(event.target.value)}
                    aria-describedby={
                      deletion.error ? "delete-site-error" : undefined
                    }
                    className="h-9"
                  />
                </div>
                {deletion.error && (
                  <p
                    id="delete-site-error"
                    role="alert"
                    className="text-destructive text-sm"
                  >
                    {deletion.error.message}
                  </p>
                )}
                <div className="flex justify-end gap-2">
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <Button
                    type="submit"
                    variant="outline"
                    className={destructiveButton}
                    disabled={!confirmed || deletion.isPending}
                  >
                    Delete site
                  </Button>
                </div>
              </form>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </footer>
    </section>
  );
}
