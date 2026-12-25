import { Context, type Effect, Schema } from "effect";

export class EmailNotSent extends Schema.TaggedError<EmailNotSent>()(
  "EmailNotSent",
  { message: Schema.String },
) {}

export interface Email {
  readonly from: string;
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

// Sends through Cloudflare Email Service. The Worker provides its send_email
// binding, and tests a fake.
export class EmailSender extends Context.Service<
  EmailSender,
  { send(email: Email): Effect.Effect<void, EmailNotSent> }
>()("notifications/EmailSender") {}
