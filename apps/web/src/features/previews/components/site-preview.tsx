import { Button } from "@/components/ui/button";
import type { Deployment } from "@/features/deployments/model/deployment";
import { cn } from "@/lib/utils";
import { previewImageUrl } from "../api/previews.api";
import { useRetryPreviewMutation } from "../api/previews.queries";
import { previewMessage, previewSituation } from "../model/preview";

export function SitePreview({
  deployment,
  address,
  className,
}: {
  deployment: Deployment;
  address: string;
  className?: string;
}) {
  const situation = previewSituation(deployment);
  const retry = useRetryPreviewMutation();
  const message = previewMessage(situation);
  const box = cn(
    "aspect-[16/10] w-full overflow-hidden rounded-md border bg-canvas",
    className,
  );

  if (situation.kind === "ready" || situation.kind === "kept") {
    const picture = (
      <img
        src={previewImageUrl(deployment.id)}
        alt=""
        width={1280}
        height={800}
        className="size-full object-cover object-top"
      />
    );
    if (situation.kind === "kept") return <div className={box}>{picture}</div>;
    // The address beside the picture links to the same place, so keyboards
    // and screen readers skip this one.
    return (
      <div aria-hidden className={box}>
        <a
          href={`https://${address}`}
          target="_blank"
          rel="noreferrer"
          tabIndex={-1}
          className="block size-full"
        >
          {picture}
        </a>
      </div>
    );
  }

  return (
    <div
      className={cn(
        box,
        "flex flex-col items-center justify-center gap-3 p-4 text-center text-muted-foreground text-sm",
      )}
    >
      <p className="max-w-56 text-balance">{message}</p>
      {situation.kind === "captureFailed" && (
        <>
          <Button
            variant="outline"
            size="lg"
            disabled={retry.isPending}
            onClick={() => retry.mutate(deployment.id)}
          >
            Try again
          </Button>
          {retry.error && (
            <p role="alert" className="text-foreground">
              {retry.error.message}
            </p>
          )}
        </>
      )}
    </div>
  );
}
