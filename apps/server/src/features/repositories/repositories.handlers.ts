import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { Api } from "../../api.ts";
import { GithubRepositories } from "./github-repositories.ts";

export const RepositoriesHandlers = HttpApiBuilder.group(
  Api,
  "repositories",
  Effect.fn(function* (handlers) {
    const github = yield* GithubRepositories;
    return handlers.handleAll({ list: () => github.list });
  }),
);
