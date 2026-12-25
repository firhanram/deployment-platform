import { Config, Context, Effect, Layer, Option } from "effect";
import { EmailSender } from "./email-sender.ts";
import { failureEmail } from "./failure-email.ts";
import { FailureEmailsRepository } from "./failure-emails.repository.ts";

// One try each Cron run, a minute apart, covers Email Service's rate limits
// and short outages without sending to an address that keeps refusing.
export const maxAttempts = 3;

// Only one deployment builds at a time, so a run rarely finds more than one.
const perRun = 10;

const setting = (name: string) =>
  Config.option(Config.String(name)).pipe(
    Config.map(Option.filter((value) => value.trim() !== "")),
  );

const loadSettings = Effect.gen(function* () {
  const settings = {
    NOTIFICATION_FROM: yield* setting("NOTIFICATION_FROM"),
    OWNER_EMAIL: yield* setting("OWNER_EMAIL"),
    DASHBOARD_HOSTNAME: yield* setting("DASHBOARD_HOSTNAME"),
  };
  const missing = Object.entries(settings)
    .filter(([, value]) => Option.isNone(value))
    .map(([name]) => name);
  return { settings: Option.all(settings), missing };
}).pipe(Effect.orDie);

export class FailureEmails extends Context.Service<
  FailureEmails,
  { readonly sendPending: Effect.Effect<void> }
>()("notifications/FailureEmails") {
  static readonly layer = Layer.effect(
    FailureEmails,
    Effect.gen(function* () {
      const emails = yield* FailureEmailsRepository;
      const sender = yield* EmailSender;

      // Emails are dropped rather than kept for later, so setting the sender
      // afterwards does not send a pile of old failures.
      const skip = (missing: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          const skipped = yield* emails.skipPending;
          if (skipped > 0) {
            yield* Effect.logInfo(
              `${missing.join(", ")} not set, so ${skipped} failure email(s) were not sent`,
            );
          }
        });

      const sendPending = Effect.gen(function* () {
        const { settings, missing } = yield* loadSettings;
        if (Option.isNone(settings)) return yield* skip(missing);
        const {
          NOTIFICATION_FROM: from,
          OWNER_EMAIL: to,
          DASHBOARD_HOSTNAME: dashboardHostname,
        } = settings.value;

        // A failed send ends the run: the next email would most likely meet
        // the same limit or outage, and the failed one is tried next minute.
        for (let tried = 0; tried < perRun; tried++) {
          const claimed = yield* emails.claimNext;
          if (Option.isNone(claimed)) return;
          const { deployment, attempts } = claimed.value;
          const sent = yield* sender
            .send({ from, to, ...failureEmail(deployment, dashboardHostname) })
            .pipe(
              Effect.as(true),
              Effect.catch((error) =>
                Effect.logWarning(
                  `The failure email of deployment ${deployment.id} was not sent (attempt ${attempts} of ${maxAttempts}): ${error.message}`,
                ).pipe(Effect.as(false)),
              ),
            );
          if (sent) {
            yield* emails.finish(deployment.id, "sent");
          } else {
            yield* emails.finish(
              deployment.id,
              attempts < maxAttempts ? "pending" : "failed",
            );
            return;
          }
        }
      }).pipe(Effect.withSpan("FailureEmails.sendPending"));

      return FailureEmails.of({ sendPending });
    }),
  );
}
