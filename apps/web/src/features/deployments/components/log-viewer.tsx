import { cn } from "cn";
import { ArrowDownIcon, ChevronDownIcon, SearchIcon } from "lucide-react";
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
  type LogLine,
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

  useEffect(() => {
    if (log.ended) onEnd?.();
  }, [log.ended, onEnd]);

  return (
    <LogPanel
      lines={log.lines}
      status={status}
      notice={
        log.connection === "reconnecting"
          ? "Connection lost. Reconnecting…"
          : undefined
      }
      emptyMessage={
        log.connection === "connecting"
          ? "Loading the log…"
          : log.ended
            ? "This deployment wrote no output."
            : "Waiting for output…"
      }
    />
  );
}

export interface LogPanelLine extends LogLine {
  // Site logs say where a line came from. Build logs leave it out.
  source?: "stdout" | "stderr" | "agent";
}

// The log card shared by build logs and site logs, so both look and behave
// the same.
export function LogPanel({
  lines,
  title = "Log",
  collapsible = true,
  tall = false,
  status,
  notice,
  emptyMessage,
}: {
  lines: LogPanelLine[];
  title?: string;
  collapsible?: boolean;
  tall?: boolean;
  status?: ReactNode;
  notice?: ReactNode;
  emptyMessage: string;
}) {
  const [open, setOpen] = useState(true);
  const [follow, setFollow] = useState(true);
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const scroller = useRef<HTMLElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const bodyId = useId();

  const shown = findInLog(lines, query);

  // Follows new output while scrolled to the end, so a finished log also
  // opens with its end in view. Depends on the lines themselves, not their
  // count, because a site log stops growing once it keeps its newest lines.
  // biome-ignore lint/correctness/useExhaustiveDependencies: lines and query change what is shown
  useLayoutEffect(() => {
    const element = scroller.current;
    if (follow && element) {
      element.scrollTop = element.scrollHeight;
    }
  }, [follow, lines, query]);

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
      await navigator.clipboard.writeText(logAsText(lines));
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
      <h2 id={titleId} className="flex h-14 items-center gap-4 border-b px-5">
        {collapsible ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={() => setOpen((value) => !value)}
            className="-mx-1 flex flex-1 items-center gap-2 rounded-md px-1 py-1 text-left font-medium text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <ChevronDownIcon
              aria-hidden
              className={cn(
                "size-4 transition-transform",
                !open && "-rotate-90",
              )}
            />
            {title}
          </button>
        ) : (
          <span className="flex-1 font-medium text-base">{title}</span>
        )}
        {status && (
          <span className="flex min-w-0 items-center gap-2 font-normal text-muted-foreground text-sm tabular-nums">
            {status}
          </span>
        )}
      </h2>
      <div id={bodyId} hidden={!open}>
        <div className="flex flex-wrap items-center gap-2 px-5 py-3">
          <Button
            variant="outline"
            onClick={copy}
            disabled={lines.length === 0}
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
            {lineCount(shown.length, lines.length)}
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
        <div role="status" className="empty:hidden">
          {notice && (
            <p className="px-5 pb-2 text-muted-foreground text-sm">{notice}</p>
          )}
        </div>
        <div className="relative">
          <section
            ref={scroller}
            onScroll={onScroll}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region needs focus to scroll by keyboard
            tabIndex={0}
            aria-label="Log output"
            className={cn(
              "overflow-auto pt-1 pb-4 font-mono text-[13px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset",
              tall ? "h-[max(320px,calc(100dvh-280px))]" : "max-h-[60vh]",
            )}
          >
            {lines.length === 0 ? (
              <p className="px-5 py-1 font-sans text-muted-foreground text-sm">
                {emptyMessage}
              </p>
            ) : shown.length === 0 ? (
              <p className="px-5 py-1 font-sans text-muted-foreground text-sm">
                No lines match "{query.trim()}".
              </p>
            ) : (
              <ol className="min-w-max">
                {shown.map((line, index) => (
                  <li
                    // biome-ignore lint/suspicious/noArrayIndexKey: lines are only added at the end or replaced together
                    key={index}
                    className={cn(
                      "flex min-h-6 items-center gap-6 border-l-2 border-transparent px-5 leading-[1.43]",
                      line.source === "stderr" && "border-muted-foreground",
                    )}
                  >
                    <time
                      dateTime={new Date(line.time).toISOString()}
                      className="shrink-0 text-muted-foreground tabular-nums"
                    >
                      {formatLogTime(line.time)}
                    </time>
                    <span
                      className={cn(
                        "whitespace-pre",
                        line.source === "agent" &&
                          "font-sans text-muted-foreground",
                      )}
                    >
                      {line.source === "stderr" && (
                        <span className="sr-only">Error output: </span>
                      )}
                      {line.source === "agent" && (
                        <span className="sr-only">Note from the agent: </span>
                      )}
                      {line.text}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>
          {!follow && lines.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setFollow(true)}
              className="absolute right-5 bottom-3 bg-card shadow-none"
            >
              <ArrowDownIcon aria-hidden />
              Jump to newest line
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
