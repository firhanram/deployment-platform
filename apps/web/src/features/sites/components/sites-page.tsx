import { CreateSiteForm } from "./create-site-form";
import { SiteList } from "./site-list";

export function SitesPage() {
  return (
    <main className="mx-auto max-w-2xl space-y-8 p-8">
      <h1 className="font-semibold text-2xl">Sites</h1>
      <CreateSiteForm />
      <SiteList />
    </main>
  );
}
