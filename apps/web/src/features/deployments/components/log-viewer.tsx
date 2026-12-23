import { cn } from "cn";
import { ChevronDownIcon, SearchIcon } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { useBuildLog } from "../hooks/use-build-log";
import {
  findInLog,
  formatLogTime,
  lineCount,
  logAsText,
} from "../model/build-log";

const isMac =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform);

export function LogViewer({
  deploymentId,
  status,
  onEnd,
}: {
  deploymentId: string;
  status?: ReactNode;
  onEnd?: () => void;
}) {
  const log = useBuildLog(deploymentId);
  const [open, setOpen] = useState(true);
  const [follow, setFollow] = useState(true);
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const scroller = useRef<HTMLElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const bodyId = useId();

  const shown = findInLog(log.lines, query);

  // Follows new output while scrolled to the end, so a finished log also
  // opens with its end in view.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (follow && element && shown.length > 0) {
      element.scrollTop = element.scrollHeight;
    }
  }, [follow, shown.length]);

  useEffect(() => {
    if (log.ended) onEnd?.();
  }, [log.ended, onEnd]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  const onScroll = () => {
    const element = scroller.current;
    if (!element) return;
    const atEnd =
      element.scrollHeight - element.scrollTop - element.clientHeight < 8;
    if (atEnd !== follow) setFollow(atEnd);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
      event.preventDefault();
      findInput.current?.focus();
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(logAsText(log.lines));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section
      aria-labelledby={titleId}
      className="overflow-hidden rounded-lg border bg-card"
      onKeyDown={onKeyDown}
    >
      <h2 id={titleId} className="flex h-14 items-center border-b px-5">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((value) => !value)}
          className="-mx-1 flex flex-1 items-center gap-2 rounded-md px-1 py-1 text-left font-medium text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <ChevronDownIcon
            aria-hidden
            className={cn("size-4 transition-transform", !open && "-rotate-90")}
          />
          Log
        </button>
        {status && (
          <span className="flex items-center gap-2 text-muted-foreground text-sm tabular-nums">
            {status}
          </span>
        )}
      </h2>
      <div id={bodyId} hidden={!open}>
        <div className="flex flex-wrap items-center gap-2 px-5 py-3">
          <Button
            variant="outline"
            onClick={copy}
            disabled={log.lines.length === 0}
          >
            {copied ? "Copied" : "Copy"}
          </Button>
          <Button
            variant="outline"
            aria-pressed={follow}
            onClick={() => setFollow((value) => !value)}
            className="aria-pressed:border-muted-foreground aria-pressed:bg-muted"
          >
            Follow log
          </Button>
          <span className="flex-1 text-muted-foreground text-sm tabular-nums">
            {lineCount(shown.length, log.lines.length)}
          </span>
          <label className="relative flex h-9 w-full items-center gap-2 rounded-md border px-2.5 focus-within:ring-3 focus-within:ring-ring/50 sm:w-70">
            <SearchIcon
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
            />
            <span className="sr-only">Find in log</span>
            <input
              ref={findInput}
              type="search"
              placeholder="Find in log"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
            <kbd className="rounded border px-1.5 py-px font-sans text-xs">
              {isMac ? "⌘F" : "Ctrl+F"}
            </kbd>
          </label>
        </div>
        {log.connection === "reconnecting" && (
          <p role="status" className="px-5 pb-2 text-muted-foreground text-sm">
            Connection lost. Reconnecting…
          </p>
        )}
        <section
          ref={scroller}
          onScroll={onScroll}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region needs focus to scroll by keyboard
          tabIndex={0}
          aria-label="Log output"
          className="max-h-[60vh] overflow-auto pt-1 pb-4 font-mono text-[13px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
        >
          {log.lines.length === 0 ? (
            <p className="px-5 py-1 font-sans text-muted-foreground text-sm">
              {log.connection === "connecting"
                ? "Loading the log…"
                : log.ended
                  ? "This deployment wrote no output."
                  : "Waiting for output…"}
            </p>
          ) : shown.length === 0 ? (
            <p className="px-5 py-1 font-sans text-muted-foreground text-sm">
              No lines match "{query.trim()}".
            </p>
          ) : (
            <ol className="min-w-max">
              {shown.map((line, index) => (
                <li
                  // biome-ignore lint/suspicious/noArrayIndexKey: the log only grows at the end
                  key={index}
                  className="flex min-h-6 items-center gap-6 px-5 leading-[1.43]"
                >
                  <time
                    dateTime={new Date(line.time).toISOString()}
                    className="shrink-0 text-muted-foreground tabular-nums"
                  >
                    {formatLogTime(line.time)}
                  </time>
                  <span className="whitespace-pre">{line.text}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </section>
  );
}
