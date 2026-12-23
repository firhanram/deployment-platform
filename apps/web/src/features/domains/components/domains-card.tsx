import { useQuery } from "@tanstack/react-query";
import {
  CheckIcon,
  CircleXIcon,
  LoaderCircleIcon,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useDelayed } from "@/lib/use-delayed";
import { cn } from "@/lib/utils";
import {
  domainsQueryOptions,
  useRetryDomainMutation,
} from "../api/domains.queries";
import {
  type Domain,
  type DomainStatus,
  dnsRecordFor,
  domainsOfSite,
} from "../model/domain";
import { AddDomainDialog } from "./add-domain-dialog";
import { RemoveDomainDialog } from "./remove-domain-dialog";

const statusStyles: Record<
  DomainStatus,
  { icon: LucideIcon; label: string; className: string }
> = {
  configuring: {
    icon: LoaderCircleIcon,
    label: "Setting up",
    className: "text-muted-foreground",
  },
  ready: {
    icon: CheckIcon,
    label: "Ready",
    className: "text-muted-foreground",
  },
  failed: { icon: CircleXIcon, label: "Failed", className: "text-destructive" },
  removing: {
    icon: LoaderCircleIcon,
    label: "Removing",
    className: "text-muted-foreground",
  },
};

export function DomainsCard({
  site,
  siteAddress,
  domain,
}: {
  site: { id: string; name: string };
  siteAddress: string;
  domain: string;
}) {
  const { data, isPending, error } = useQuery(domainsQueryOptions);
  const domains = domainsOfSite(data ?? [], site.id);
  const showPlaceholder = useDelayed(isPending, 300);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Domain>();

  return (
    <section
      id="domains"
      aria-labelledby="domains-heading"
      className="scroll-mt-20 overflow-hidden rounded-lg border bg-card"
    >
      <div className="space-y-4 p-5">
        <div className="space-y-1">
          <h2 id="domains-heading" className="font-medium text-base">
            Domains
          </h2>
          <p className="text-muted-foreground text-sm">
            The site's address, and any custom domains that point to it.
          </p>
        </div>
        <ul>
          <li className="flex items-center gap-4 border-t pt-3.5 pb-1">
            <DomainName hostname={siteAddress} kind="Site address" />
          </li>
          {domains.map((custom) => (
            <CustomDomainRow
              key={custom.id}
              custom={custom}
              siteAddress={siteAddress}
              domain={domain}
              onRemove={() => setRemoving(custom)}
            />
          ))}
        </ul>
        {isPending
          ? showPlaceholder && (
              <div aria-hidden className="space-y-2 border-t pt-3.5">
                <div className="h-3.5 w-1/3 animate-pulse rounded bg-muted" />
                <div className="h-3.5 w-1/5 animate-pulse rounded bg-muted" />
              </div>
            )
          : error && (
              <p role="alert" className="text-destructive text-sm">
                Custom domains could not be loaded. Reload the page to try
                again.
              </p>
            )}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t bg-canvas px-5 py-3">
        <p className="flex-1 text-muted-foreground text-sm">
          HTTPS is set up for you once a domain's DNS record points to the site.
        </p>
        <Button variant="outline" onClick={() => setAdding(true)}>
          Add custom domain
        </Button>
      </div>
      <AddDomainDialog
        siteId={site.id}
        siteAddress={siteAddress}
        domain={domain}
        open={adding}
        onOpenChange={setAdding}
      />
      <RemoveDomainDialog
        domain={removing}
        siteName={site.name}
        siteAddress={siteAddress}
        onOpenChange={(open) => !open && setRemoving(undefined)}
      />
    </section>
  );
}

function DomainName({
  hostname,
  kind,
  link = false,
}: {
  hostname: string;
  kind: string;
  link?: boolean;
}) {
  return (
    <div className="min-w-0 flex-1 space-y-0.5 text-sm">
      <p className="truncate font-medium">
        {link ? (
          <a
            href={`https://${hostname}`}
            target="_blank"
            rel="noreferrer"
            className="underline-offset-4 hover:underline"
          >
            {hostname}
          </a>
        ) : (
          hostname
        )}
      </p>
      <p className="text-muted-foreground">{kind}</p>
    </div>
  );
}

function CustomDomainRow({
  custom,
  siteAddress,
  domain,
  onRemove,
}: {
  custom: Domain;
  siteAddress: string;
  domain: string;
  onRemove: () => void;
}) {
  const retry = useRetryDomainMutation();
  const { icon: Icon, label, className } = statusStyles[custom.status];

  return (
    <li className="space-y-3 border-t pt-3.5 pb-1 [&:not(:last-child)]:pb-3.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <DomainName
          hostname={custom.hostname}
          kind="Custom domain"
          link={custom.status === "ready"}
        />
        <span
          aria-live="polite"
          className={cn("inline-flex items-center gap-2 text-sm", className)}
        >
          <Icon aria-hidden className="size-4" />
          {label}
        </span>
        <div className="flex gap-2">
          {custom.status === "failed" && (
            <Button
              variant="outline"
              disabled={retry.isPending}
              aria-label={`Try ${custom.hostname} again`}
              onClick={() => retry.mutate(custom.id)}
            >
              Try again
            </Button>
          )}
          <Button
            variant="outline"
            className="text-destructive hover:text-destructive"
            aria-label={`Remove ${custom.hostname}`}
            onClick={onRemove}
          >
            Remove
          </Button>
        </div>
      </div>
      {custom.status === "failed" && (
        <p className="text-destructive text-sm">
          {custom.failureReason ?? "The domain could not be set up."}
          {retry.error && ` ${retry.error.message}`}
        </p>
      )}
      {custom.status === "removing" && custom.failureReason && (
        <p className="text-muted-foreground text-sm">
          {custom.failureReason} Trying again.
        </p>
      )}
      {custom.status === "configuring" && (
        <DnsRecordNote
          custom={custom}
          siteAddress={siteAddress}
          domain={domain}
        />
      )}
    </li>
  );
}

function DnsRecordNote({
  custom,
  siteAddress,
  domain,
}: {
  custom: Domain;
  siteAddress: string;
  domain: string;
}) {
  const record = dnsRecordFor(custom.hostname, domain, siteAddress);
  const cells = [
    { label: "Type", value: record.type },
    { label: "Name", value: record.name },
    { label: "Target", value: record.target },
    { label: "Proxy status", value: "DNS only" },
  ];

  return (
    <div className="space-y-3 rounded-lg border bg-canvas p-4 text-sm">
      <p>
        Add this record to the DNS of {domain}. The domain goes live once the
        record points to the site and HTTPS is ready, usually within a few
        minutes.
      </p>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-[auto_auto_1fr_auto]">
        {cells.map((cell) => (
          <div key={cell.label} className="min-w-0 space-y-1">
            <dt className="text-muted-foreground">{cell.label}</dt>
            <dd className="break-all font-mono text-[13px]">{cell.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
