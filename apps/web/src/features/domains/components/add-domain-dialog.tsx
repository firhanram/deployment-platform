import { useQuery } from "@tanstack/react-query";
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
import { sitesQueryOptions } from "@/features/sites/api/sites.queries";
import { cn } from "@/lib/utils";
import {
  domainsQueryOptions,
  useCreateDomainMutation,
} from "../api/domains.queries";
import {
  mainDomainHolder,
  normalizeDomainName,
  validateDomainName,
} from "../model/domain";

type Choice = "name" | "main";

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
  const [choice, setChoice] = useState<Choice>("name");
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();
  const create = useCreateDomainMutation();
  const { data: domains = [] } = useQuery(domainsQueryOptions);
  const { data: sites = [] } = useQuery(sitesQueryOptions);

  const holderId = mainDomainHolder(domains, domain);
  const holder =
    holderId === siteId
      ? "this site"
      : sites.find((site) => site.id === holderId)?.name;
  const mainTaken = holderId !== undefined;

  const changeOpen = (next: boolean) => {
    if (!next) {
      setChoice("name");
      setName("");
      setError(undefined);
      create.reset();
    }
    onOpenChange(next);
  };

  const changeChoice = (next: Choice) => {
    setChoice(next);
    setError(undefined);
    create.reset();
  };

  const submit = () => {
    if (choice === "main") {
      create.mutate(
        { siteId, main: true },
        { onSuccess: () => changeOpen(false) },
      );
      return;
    }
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
            Choose a name under {domain}, or {domain} itself. The DNS record and
            HTTPS are set up for you.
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
          <fieldset
            className="space-y-3"
            aria-describedby={
              shownError
                ? "custom-domain-hint custom-domain-error"
                : "custom-domain-hint"
            }
          >
            <legend className="mb-2 font-medium text-sm">Domain</legend>
            <ChoiceOption
              value="name"
              checked={choice === "name"}
              onSelect={changeChoice}
              label={`A name under ${domain}`}
            />
            {choice === "name" && (
              <div className="relative ml-7">
                <Label htmlFor="custom-domain-name" className="sr-only">
                  Name under {domain}
                </Label>
                <Input
                  ref={input}
                  id="custom-domain-name"
                  value={name}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => setName(event.target.value)}
                  aria-invalid={Boolean(shownError)}
                  className="h-9 pr-32"
                />
                <span
                  aria-hidden
                  className="-translate-y-1/2 pointer-events-none absolute top-1/2 right-3 text-muted-foreground text-sm"
                >
                  .{domain}
                </span>
              </div>
            )}
            <ChoiceOption
              value="main"
              checked={choice === "main"}
              disabled={mainTaken}
              onSelect={changeChoice}
              label={domain}
              hint={
                mainTaken
                  ? `Used by ${holder ?? "another site"}.`
                  : "Only one site can use it."
              }
            />
          </fieldset>
          <div className="space-y-2">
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

function ChoiceOption({
  value,
  checked,
  disabled = false,
  onSelect,
  label,
  hint,
}: {
  value: Choice;
  checked: boolean;
  disabled?: boolean;
  onSelect: (value: Choice) => void;
  label: string;
  hint?: string;
}) {
  const id = `custom-domain-${value}`;
  return (
    <div className="flex items-start gap-3">
      <input
        type="radio"
        id={id}
        name="custom-domain-choice"
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={() => onSelect(value)}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="mt-0.5 size-4 accent-primary disabled:cursor-not-allowed"
      />
      <div className="space-y-0.5 text-sm">
        <label
          htmlFor={id}
          className={cn(
            "font-medium",
            disabled && "cursor-not-allowed text-muted-foreground",
          )}
        >
          {label}
        </label>
        {hint && (
          <p id={`${id}-hint`} className="text-muted-foreground">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}
