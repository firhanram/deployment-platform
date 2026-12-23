import { Link } from "@tanstack/react-router";
import { PageNotice } from "@/components/page-notice";
import { buttonVariants } from "@/components/ui/button";

export function SiteNotFound({ slug }: { slug: string }) {
  return (
    <PageNotice>
      <p>No site is called "{slug}". It may have been deleted.</p>
      <Link to="/" className={buttonVariants({ variant: "outline" })}>
        All sites
      </Link>
    </PageNotice>
  );
}
