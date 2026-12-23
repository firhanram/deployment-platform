import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { useAddSiteForm } from "../hooks/use-add-site-form";
import { useAddressDomain } from "../hooks/use-address-domain";
import { siteAddress, toSlug } from "../model/site";

export function AddSiteForm() {
  const domain = useAddressDomain();
  const { form, changeRepository, changeName, submitError, isPending } =
    useAddSiteForm(domain);
  const repositoryInput = useRef<HTMLInputElement>(null);

  useEffect(() => repositoryInput.current?.focus(), []);

  return (
    <form
      noValidate
      className="space-y-6 rounded-lg border bg-card p-6"
      onSubmit={(event) => {
        event.preventDefault();
        form.handleSubmit();
      }}
    >
      <form.Field name="repository">
        {(field) => (
          <Field
            id={field.name}
            label="Repository"
            hint="The GitHub repository to deploy from, written as owner/name."
            error={field.state.meta.errors[0]}
          >
            {(describedBy) => (
              <Input
                ref={repositoryInput}
                id={field.name}
                value={field.state.value}
                placeholder="owner/name"
                autoComplete="off"
                spellCheck={false}
                onBlur={field.handleBlur}
                onChange={(event) => changeRepository(event.target.value)}
                aria-invalid={Boolean(field.state.meta.errors[0])}
                aria-describedby={describedBy}
                className="h-9"
              />
            )}
          </Field>
        )}
      </form.Field>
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
                <Input
                  id={field.name}
                  value={field.state.value}
                  autoComplete="off"
                  onBlur={field.handleBlur}
                  onChange={(event) => changeName(event.target.value)}
                  aria-invalid={Boolean(field.state.meta.errors[0])}
                  aria-describedby={describedBy}
                  className="h-9"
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
                onChange={(event) => field.handleChange(event.target.value)}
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
