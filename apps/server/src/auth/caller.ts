import { Option } from "effect";
import type { AccessClaims } from "./access-token.ts";

export type Caller =
  | { readonly _tag: "Owner"; readonly email: string }
  | { readonly _tag: "Agent" };

export const identifyCaller = (
  claims: AccessClaims,
  known: {
    readonly ownerEmail: string;
    readonly agentClientId: Option.Option<string>;
  },
): Option.Option<Caller> => {
  if (
    claims.email !== undefined &&
    claims.email.toLowerCase() === known.ownerEmail.toLowerCase()
  ) {
    return Option.some({ _tag: "Owner", email: claims.email });
  }
  if (
    claims.common_name !== undefined &&
    Option.contains(known.agentClientId, claims.common_name)
  ) {
    return Option.some({ _tag: "Agent" });
  }
  return Option.none();
};

const isAgentPath = (path: string) =>
  path === "/api/agent" || path.startsWith("/api/agent/");

export const isAllowed = (caller: Caller, path: string) =>
  isAgentPath(path) ? caller._tag === "Agent" : caller._tag === "Owner";
