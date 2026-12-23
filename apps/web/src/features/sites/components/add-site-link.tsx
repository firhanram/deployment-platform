import { Link } from "@tanstack/react-router";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function AddSiteLink({ className }: { className?: string }) {
  return (
    <Link
      to="/sites/new"
      className={cn(buttonVariants({ size: "lg" }), "h-10 px-3.5", className)}
    >
      Add site
    </Link>
  );
}
