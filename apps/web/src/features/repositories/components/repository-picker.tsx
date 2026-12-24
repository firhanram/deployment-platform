import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FolderGit2Icon, LockIcon, SearchIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { RelativeTime } from "@/components/relative-time";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDelayed } from "@/lib/use-delayed";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";
import { repositoriesQueryOptions } from "../api/repositories.queries";
import {
  filterRepositories,
  type Repository,
  repositoryName,
} from "../model/repository";

const githubInstallations = "https://github.com/settings/installations";

export function RepositoryPicker({
  onChoose,
}: {
  onChoose: (repository: Repository) => void;
}) {
  const { data, isPending, error, refetch, isFetching } = useQuery(
    repositoriesQueryOptions,
  );
  const [search, setSearch] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const showPlaceholder = useDelayed(isPending, 300);
  const now = useNow(60_000);
  const repositories = filterRepositories(data ?? [], search);

  useEffect(() => searchInput.current?.focus(), []);

  return (
    <section
      aria-labelledby="repository-picker-heading"
      className="overflow-hidden rounded-lg border bg-card"
    >
      <div className="space-y-4 px-6 py-5">
        <div className="space-y-1">
          <h2 id="repository-picker-heading" className="font-medium text-base">
            Choose a repository
          </h2>
          <p className="text-muted-foreground text-sm">
            From your GitHub account, most recently updated first.
          </p>
        </div>
        <div className="relative">
          <SearchIcon
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            ref={searchInput}
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search repositories"
            aria-label="Search repositories"
            autoComplete="off"
            spellCheck={false}
            className="h-9 pl-9"
          />
        </div>
      </div>
      {isPending ? (
        showPlaceholder ? (
          <RowPlaceholders />
        ) : (
          <div className="h-[268px] border-t" />
        )
      ) : error ? (
        <Notice>
          <p role="alert">Your repositories could not be loaded from GitHub.</p>
          <Button
            variant="outline"
            disabled={isFetching}
            onClick={() => refetch()}
          >
            Try again
          </Button>
        </Notice>
      ) : data.length === 0 ? (
        <Notice>
          <p>
            No repositories found. Give the dashboard access to one on GitHub.
          </p>
          <a
            href={githubInstallations}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ variant: "outline" })}
          >
            Open GitHub
          </a>
        </Notice>
      ) : repositories.length === 0 ? (
        <Notice>
          <p>No repositories match "{search.trim()}".</p>
          <Button variant="outline" onClick={() => setSearch("")}>
            Clear search
          </Button>
        </Notice>
      ) : (
        <ul className="relative max-h-[402px] overflow-y-auto">
          {repositories.map((repository) => (
            <li
              key={repository.fullName}
              className="flex items-center gap-3 border-t px-6 py-3"
            >
              <FolderGit2Icon
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground"
              />
              <div className="min-w-0 flex-1 space-y-0.5 text-sm">
                <p className="flex items-center gap-1.5 font-medium">
                  <span className="truncate" title={repository.fullName}>
                    {repositoryName(repository.fullName)}
                  </span>
                  {repository.private && <PrivateLock />}
                </p>
                {repository.pushedAt && (
                  <p className="text-muted-foreground">
                    Updated{" "}
                    <RelativeTime
                      iso={repository.pushedAt}
                      now={now}
                      lowercase
                    />
                  </p>
                )}
              </div>
              <Button
                variant="outline"
                aria-label={`Choose ${repository.fullName}`}
                onClick={() => onChoose(repository)}
              >
                Choose
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center justify-between gap-4 border-t bg-muted/40 px-6 py-3">
        <p className="text-muted-foreground text-sm">
          {data ? repositoryCount(data.length) : ""}
        </p>
        <Link to="/" className={cn(buttonVariants({ variant: "outline" }))}>
          Cancel
        </Link>
      </div>
    </section>
  );
}

export function PrivateLock() {
  return (
    <>
      <LockIcon
        aria-hidden
        className="size-3.5 shrink-0 text-muted-foreground"
      />
      <span className="sr-only">Private</span>
    </>
  );
}

const repositoryCount = (count: number) =>
  count === 1 ? "1 repository" : `${count} repositories`;

function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-[268px] flex-col items-center justify-center gap-3 border-t p-8 text-center text-sm">
      {children}
    </div>
  );
}

function RowPlaceholders() {
  return (
    <ul aria-hidden>
      {[0, 1, 2, 3].map((row) => (
        <li key={row} className="flex items-center gap-3 border-t px-6 py-3">
          <span className="size-4 animate-pulse rounded bg-muted" />
          <div className="flex-1 space-y-2 py-0.5">
            <div className="h-3.5 w-1/3 animate-pulse rounded bg-muted" />
            <div className="h-3.5 w-1/4 animate-pulse rounded bg-muted" />
          </div>
        </li>
      ))}
    </ul>
  );
}
