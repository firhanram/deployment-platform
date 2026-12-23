import { useForm } from "@tanstack/react-form";
import { useCreateSiteMutation } from "../api/sites.queries";
import {
  validateBranch,
  validateRepository,
  validateSiteName,
} from "../model/site";

const defaultValues = { name: "", repository: "", productionBranch: "main" };

export function useCreateSiteForm() {
  const { mutate, error } = useCreateSiteMutation();

  const form = useForm({
    defaultValues,
    validators: {
      onSubmit: ({ value }) => {
        const fields = {
          name: validateSiteName(value.name),
          repository: validateRepository(value.repository),
          productionBranch: validateBranch(value.productionBranch),
        };
        return Object.values(fields).some(Boolean) ? { fields } : undefined;
      },
    },
    onSubmit: ({ value, formApi }) =>
      mutate(
        {
          name: value.name.trim(),
          repository: value.repository.trim(),
          productionBranch: value.productionBranch.trim(),
        },
        { onSuccess: () => formApi.reset() },
      ),
  });

  return { form, submitError: error };
}
