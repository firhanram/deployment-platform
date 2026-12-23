import { type Site, siteAddress } from "../model/site";

export function SiteCard({ site, domain }: { site: Site; domain: string }) {
  return (
    <article className="flex h-full flex-col gap-3.5 rounded-lg border bg-card p-5">
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-full border font-medium text-sm"
        >
          {site.name.trim().charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1 text-sm">
          <h3 className="truncate font-medium">{site.name}</h3>
          <p className="truncate text-muted-foreground">
            {siteAddress(site.slug, domain)}
          </p>
        </div>
      </div>
      <p className="text-muted-foreground text-sm">Not deployed yet.</p>
    </article>
  );
}

export function SiteCardPlaceholder() {
  return (
    <div
      aria-hidden
      className="flex flex-col gap-3.5 rounded-lg border bg-card p-5"
    >
      <div className="flex items-center gap-3">
        <span className="size-9 animate-pulse rounded-full bg-muted" />
        <div className="flex-1 space-y-2">
          <div className="h-3.5 w-1/3 animate-pulse rounded bg-muted" />
          <div className="h-3.5 w-1/2 animate-pulse rounded bg-muted" />
        </div>
      </div>
      <div className="h-3.5 w-1/4 animate-pulse rounded bg-muted" />
    </div>
  );
}
