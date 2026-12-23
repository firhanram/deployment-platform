import { createFileRoute } from "@tanstack/react-router";
import { AddSitePage } from "@/features/sites/components/add-site-page";

export const Route = createFileRoute("/sites/new")({ component: AddSitePage });
