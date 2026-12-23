import { Layer } from "effect";
import { RequireAgent, RequireOwner } from "./require-caller.ts";

// For feature tests, which call owner and agent endpoints alike. auth.test.ts
// covers who may call what.
export const allowEveryCallerLayer = Layer.mergeAll(
  Layer.succeed(RequireOwner, (httpEffect) => httpEffect),
  Layer.succeed(RequireAgent, (httpEffect) => httpEffect),
);
