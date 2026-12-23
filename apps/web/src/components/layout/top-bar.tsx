import { Link, type LinkProps } from "@tanstack/react-router";
import { MenuIcon } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useOpenMenu } from "./app-shell";

export interface Crumb {
  label: string;
  to?: LinkProps["to"];
  params?: LinkProps["params"];
}

export function TopBar({
  crumbs,
  context,
  action,
}: {
  crumbs: Crumb[];
  context?: ReactNode;
  action?: ReactNode;
}) {
  const openMenu = useOpenMenu();

  return (
    <header className="sticky top-0 z-10 grid h-14 shrink-0 grid-cols-[1fr_auto_1fr] items-center border-b bg-canvas px-4 sm:px-8">
      <div className="flex min-w-0 items-center gap-2">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Open menu"
          className="lg:hidden"
          onClick={openMenu}
        >
          <MenuIcon />
        </Button>
        {context && (
          <span className="truncate font-medium text-sm">{context}</span>
        )}
      </div>
      <nav aria-label="Breadcrumb">
        <ol className="hidden items-center gap-2 text-sm sm:flex">
          {crumbs.map((crumb, index) => (
            <Fragment key={crumb.label}>
              {index > 0 && (
                <li aria-hidden className="text-muted-foreground">
                  /
                </li>
              )}
              <li>
                {crumb.to ? (
                  <Link
                    to={crumb.to}
                    params={crumb.params}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    {crumb.label}
                  </Link>
                ) : (
                  <span aria-current="page" className="font-medium">
                    {crumb.label}
                  </span>
                )}
              </li>
            </Fragment>
          ))}
        </ol>
      </nav>
      <div className="flex justify-end">{action}</div>
    </header>
  );
}
