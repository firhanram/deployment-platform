import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCreateDomainMutation } from "../api/domains.queries";
import { normalizeDomainName, validateDomainName } from "../model/domain";

export function AddDomainDialog({
  siteId,
  siteAddress,
  domain,
  open,
  onOpenChange,
}: {
  siteId: string;
  siteAddress: string;
  domain: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();
  const create = useCreateDomainMutation();

  const changeOpen = (next: boolean) => {
    if (!next) {
      setName("");
      setError(undefined);
      create.reset();
    }
    onOpenChange(next);
  };

  const submit = () => {
    const invalid = validateDomainName(name, domain);
    setError(invalid);
    if (invalid) return;
    create.mutate(
      { siteId, name: normalizeDomainName(name) },
      { onSuccess: () => changeOpen(false) },
    );
  };

  const shownError = error ?? create.error?.message;

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent
        showCloseButton={false}
        initialFocus={input}
        className="gap-5 p-6 sm:max-w-[480px]"
      >
        <div className="space-y-2">
          <DialogTitle>Add a custom domain</DialogTitle>
          <DialogDescription className="text-foreground">
            Choose a name under {domain}. You add its DNS record, and HTTPS is
            set up once the record points to the site.
          </DialogDescription>
        </div>
        <form
          noValidate
          className="space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="custom-domain-name">
              Domain<span className="sr-only">, under {domain}</span>
            </Label>
            <div className="relative">
              <Input
                ref={input}
                id="custom-domain-name"
                value={name}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setName(event.target.value)}
                aria-invalid={Boolean(shownError)}
                aria-describedby={
                  shownError
                    ? "custom-domain-hint custom-domain-error"
                    : "custom-domain-hint"
                }
                className="h-9 pr-32"
              />
              <span
                aria-hidden
                className="-translate-y-1/2 pointer-events-none absolute top-1/2 right-3 text-muted-foreground text-sm"
              >
                .{domain}
              </span>
            </div>
            <p
              id="custom-domain-hint"
              className="text-muted-foreground text-sm"
            >
              {siteAddress} keeps working too.
            </p>
            {shownError && (
              <p
                id="custom-domain-error"
                role="alert"
                className="text-destructive text-sm"
              >
                {shownError}
              </p>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <DialogClose render={<Button variant="outline" />}>
              Cancel
            </DialogClose>
            <Button type="submit" disabled={create.isPending}>
              Add custom domain
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
