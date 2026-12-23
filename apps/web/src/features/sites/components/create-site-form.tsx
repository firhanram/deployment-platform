import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCreateSiteForm } from "../hooks/use-create-site-form";

type FieldName = "name" | "repository" | "productionBranch";

const fields: { name: FieldName; label: string; placeholder?: string }[] = [
  { name: "name", label: "Site name" },
  { name: "repository", label: "Repository", placeholder: "owner/name" },
  { name: "productionBranch", label: "Production branch" },
];

export function CreateSiteForm() {
  const { form, submitError } = useCreateSiteForm();

  return (
    <form
      className="space-y-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        form.handleSubmit();
      }}
    >
      {fields.map(({ name, label, placeholder }) => (
        <form.Field key={name} name={name}>
          {(field) => {
            const error = field.state.meta.errors[0];
            const errorId = `${field.name}-error`;

            return (
              <div className="space-y-2">
                <Label htmlFor={field.name}>{label}</Label>
                <Input
                  id={field.name}
                  value={field.state.value}
                  placeholder={placeholder}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? errorId : undefined}
                />
                {error && (
                  <p
                    id={errorId}
                    role="alert"
                    className="text-destructive text-sm"
                  >
                    {error}
                  </p>
                )}
              </div>
            );
          }}
        </form.Field>
      ))}
      {submitError && (
        <p role="alert" className="text-destructive text-sm">
          {submitError.message}
        </p>
      )}
      <Button type="submit">Create site</Button>
    </form>
  );
}
