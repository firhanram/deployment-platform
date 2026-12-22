import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCreateSiteForm } from "../hooks/use-create-site-form";

export function CreateSiteForm() {
  const { form, submitError } = useCreateSiteForm();

  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        form.handleSubmit();
      }}
    >
      <form.Field name="name">
        {(field) => {
          const error = field.state.meta.errors[0] ?? submitError?.message;

          return (
            <>
              <Label htmlFor={field.name}>Site name</Label>
              <div className="flex gap-2">
                <Input
                  id={field.name}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  aria-invalid={Boolean(error)}
                />
                <Button type="submit">Create site</Button>
              </div>
              {error && (
                <p role="alert" className="text-destructive text-sm">
                  {error}
                </p>
              )}
            </>
          );
        }}
      </form.Field>
    </form>
  );
}
