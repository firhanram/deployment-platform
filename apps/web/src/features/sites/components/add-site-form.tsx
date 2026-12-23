import { Link } from "@tanstack/react-router";
import { FolderGit2Icon } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  PrivateLock,
  RepositoryPicker,
} from "@/features/repositories/components/repository-picker";
import { cn } from "@/lib/utils";
import { useAddSiteForm } from "../hooks/use-add-site-form";
import { useAddressDomain } from "../hooks/use-address-domain";
import { siteAddress, toSlug } from "../model/site";

export function AddSiteForm() {
  const domain = useAddressDomain();
  const {
    form,
    repository,
    chooseRepository,
    changeRepository,
    changeName,
    changeBranch,
    submitError,
    isPending,
  } = useAddSiteForm(domain);

  if (!repository) return <RepositoryPicker onChoose={chooseRepository} />;

  return (
    <form
      noValidate
      className="space-y-5 rounded-lg border bg-card p-6"
      onSubmit={(event) => {
        event.preventDefault();
        form.handleSubmit();
      }}
    >
      <fieldset className="space-y-2">
        <legend className="mb-2 font-medium text-sm">Repository</legend>
        <div className="flex h-12 items-center gap-2 rounded-[10px] border pr-2 pl-3 text-sm">
          <FolderGit2Icon
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground"
          />
          <span className="truncate font-medium">{repository.fullName}</span>
          {repository.private && <PrivateLock />}
          <Button
            type="button"
            variant="outline"
            className="ml-auto"
            aria-label={`Change repository ${repository.fullName}`}
            onClick={changeRepository}
          >
            Change
          </Button>
        </div>
      </fieldset>
      <form.Field name="name">
        {(field) => {
          const slug = toSlug(field.state.value);
          return (
            <Field
              id={field.name}
              label="Name"
              hint={slug ? `Address: ${siteAddress(slug, domain)}` : undefined}
              error={field.state.meta.errors[0]}
            >
              {(describedBy) => (
                <NameInput
                  id={field.name}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={changeName}
                  invalid={Boolean(field.state.meta.errors[0])}
                  describedBy={describedBy}
                />
              )}
            </Field>
          );
        }}
      </form.Field>
      <form.Field name="productionBranch">
        {(field) => (
          <Field
            id={field.name}
            label="Production branch"
            error={field.state.meta.errors[0]}
          >
            {(describedBy) => (
              <Input
                id={field.name}
                value={field.state.value}
                autoComplete="off"
                spellCheck={false}
                onBlur={field.handleBlur}
                onChange={(event) => changeBranch(event.target.value)}
                aria-invalid={Boolean(field.state.meta.errors[0])}
                aria-describedby={describedBy}
                className="h-9"
              />
            )}
          </Field>
        )}
      </form.Field>
      {submitError && (
        <p role="alert" className="text-destructive text-sm">
          {submitError.message}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Link to="/" className={cn(buttonVariants({ variant: "outline" }))}>
          Cancel
        </Link>
        <Button type="submit" disabled={isPending}>
          Add site
        </Button>
      </div>
    </form>
  );
}

function NameInput({
  id,
  value,
  onBlur,
  onChange,
  invalid,
  describedBy,
}: {
  id: string;
  value: string;
  onBlur: () => void;
  onChange: (value: string) => void;
  invalid: boolean;
  describedBy: string | undefined;
}) {
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);

  return (
    <Input
      ref={input}
      id={id}
      value={value}
      autoComplete="off"
      onBlur={onBlur}
      onChange={(event) => onChange(event.target.value)}
      aria-invalid={invalid}
      aria-describedby={describedBy}
      className="h-9"
    />
  );
}

function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: (describedBy: string | undefined) => ReactNode;
}) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy =
    [hint && hintId, error && errorId].filter(Boolean).join(" ") || undefined;

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {children(describedBy)}
      {hint && (
        <p id={hintId} className="text-muted-foreground text-sm">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
