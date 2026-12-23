import { Config, Effect, Option } from "effect";

export type AuthConfig =
  | {
      readonly _tag: "Access";
      readonly teamDomain: string;
      readonly audience: string;
      readonly ownerEmail: string;
      readonly agentClientId: Option.Option<string>;
    }
  | { readonly _tag: "LocalDevelopment"; readonly ownerEmail: string };

export const loadAuthConfig = Effect.gen(function* () {
  const devEmail = yield* Config.option(Config.String("ACCESS_DEV_EMAIL"));
  if (Option.isSome(devEmail)) {
    return { _tag: "LocalDevelopment", ownerEmail: devEmail.value } as const;
  }
  return {
    _tag: "Access",
    teamDomain: yield* Config.String("ACCESS_TEAM_DOMAIN"),
    audience: yield* Config.String("ACCESS_AUD"),
    ownerEmail: yield* Config.String("OWNER_EMAIL"),
    agentClientId: yield* Config.option(Config.String("AGENT_CLIENT_ID")),
  } as const;
});
