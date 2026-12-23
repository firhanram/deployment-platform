import type { ReactNode } from "react";

export function PageNotice({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-[266px] flex-col items-center justify-center gap-3 rounded-lg border bg-card p-8 text-center text-sm">
      {children}
    </div>
  );
}

export function CardPlaceholder() {
  return (
    <div aria-hidden className="space-y-4 rounded-lg border bg-card p-5">
      <div className="h-4 w-1/4 animate-pulse rounded bg-muted" />
      <div className="h-3.5 w-1/2 animate-pulse rounded bg-muted" />
      <div className="h-1.5 w-full animate-pulse rounded bg-muted" />
    </div>
  );
}
