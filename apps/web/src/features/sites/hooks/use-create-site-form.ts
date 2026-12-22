import { useForm } from "@tanstack/react-form";
import { useCreateSiteMutation } from "../api/sites.queries";
import { validateSiteName } from "../model/site";

export function useCreateSiteForm() {
  const { mutate, error } = useCreateSiteMutation();

  const form = useForm({
    defaultValues: { name: "" },
    validators: {
      onSubmit: ({ value }) => {
        const name = validateSiteName(value.name);
        return name ? { fields: { name } } : undefined;
      },
    },
    onSubmit: ({ value, formApi }) =>
      mutate(value, { onSuccess: () => formApi.reset() }),
  });

  return { form, submitError: error };
}
