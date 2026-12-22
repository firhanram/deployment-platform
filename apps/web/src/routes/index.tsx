import { createFileRoute } from "@tanstack/react-router";
import { SitesPage } from "@/features/sites/components/sites-page";

export const Route = createFileRoute("/")({ component: SitesPage });
