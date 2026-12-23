import { TopBar } from "@/components/layout/top-bar";
import { AddSiteForm } from "./add-site-form";

export function AddSitePage() {
  return (
    <>
      <TopBar crumbs={[{ label: "Sites", to: "/" }, { label: "Add a site" }]} />
      <main
        id="content"
        className="flex justify-center px-4 py-8 sm:px-8 sm:pt-20"
      >
        <div className="w-full max-w-[520px] space-y-6">
          <h1 className="font-semibold text-2xl">Add a site</h1>
          <AddSiteForm />
        </div>
      </main>
    </>
  );
}
