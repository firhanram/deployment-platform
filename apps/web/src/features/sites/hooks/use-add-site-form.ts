import { useForm } from "@tanstack/react-form";
import { useNavigate } from "@tanstack/react-router";
import { useRef } from "react";
import { useCreateSiteMutation } from "../api/sites.queries";
import {
  nameFromRepository,
  validateBranch,
  validateRepository,
  validateSiteName,
} from "../model/site";

const defaultValues = { repository: "", name: "", productionBranch: "main" };

export function useAddSiteForm(domain: string) {
  const navigate = useNavigate();
  const { mutate, error, isPending } = useCreateSiteMutation();
  const nameEdited = useRef(false);

  const form = useForm({
    defaultValues,
    validators: {
      onSubmit: ({ value }) => {
        const fields = {
          repository: validateRepository(value.repository),
          name: validateSiteName(value.name, domain),
          productionBranch: validateBranch(value.productionBranch),
        };
        return Object.values(fields).some(Boolean) ? { fields } : undefined;
      },
    },
    onSubmit: ({ value }) =>
      mutate(
        {
          name: value.name.trim(),
          repository: value.repository.trim(),
          productionBranch: value.productionBranch.trim(),
        },
        { onSuccess: () => navigate({ to: "/" }) },
      ),
  });

  const changeRepository = (repository: string) => {
    form.setFieldValue("repository", repository);
    if (!nameEdited.current) {
      form.setFieldValue("name", nameFromRepository(repository));
    }
  };

  const changeName = (name: string) => {
    nameEdited.current = name !== "";
    form.setFieldValue("name", name);
  };

  return { form, changeRepository, changeName, submitError: error, isPending };
}
