import { useForm } from "@tanstack/react-form";
import { useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import type { Repository } from "@/features/repositories/model/repository";
import { useCreateSiteMutation } from "../api/sites.queries";
import {
  nameFromRepository,
  validateBranch,
  validateSiteName,
} from "../model/site";

const defaultValues = { name: "", productionBranch: "" };

export function useAddSiteForm(domain: string) {
  const navigate = useNavigate();
  const { mutate, error, isPending, reset } = useCreateSiteMutation();
  const [repository, setRepository] = useState<Repository>();
  const nameEdited = useRef(false);
  const branchEdited = useRef(false);

  const form = useForm({
    defaultValues,
    validators: {
      onSubmit: ({ value }) => {
        const fields = {
          name: validateSiteName(value.name, domain),
          productionBranch: validateBranch(value.productionBranch),
        };
        return Object.values(fields).some(Boolean) ? { fields } : undefined;
      },
    },
    onSubmit: ({ value }) => {
      if (!repository) return;
      mutate(
        {
          name: value.name.trim(),
          repository: repository.fullName,
          productionBranch: value.productionBranch.trim(),
        },
        {
          onSuccess: (site) =>
            navigate({ to: "/sites/$slug", params: { slug: site.slug } }),
        },
      );
    },
  });

  const chooseRepository = (chosen: Repository) => {
    setRepository(chosen);
    reset();
    if (!nameEdited.current) {
      form.setFieldValue("name", nameFromRepository(chosen.fullName));
    }
    if (!branchEdited.current) {
      form.setFieldValue("productionBranch", chosen.defaultBranch);
    }
  };

  const changeRepository = () => setRepository(undefined);

  const changeName = (name: string) => {
    nameEdited.current = name !== "";
    form.setFieldValue("name", name);
  };

  const changeBranch = (branch: string) => {
    branchEdited.current = branch !== "";
    form.setFieldValue("productionBranch", branch);
  };

  return {
    form,
    repository,
    chooseRepository,
    changeRepository,
    changeName,
    changeBranch,
    submitError: error,
    isPending,
  };
}
