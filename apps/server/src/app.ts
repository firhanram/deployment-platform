import { Layer } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { Api } from "./api.ts";
import { AuthLayer } from "./auth/auth.middleware.ts";
import { SitesHandlers } from "./features/sites/sites.handlers.ts";
import { SitesRepository } from "./features/sites/sites.repository.ts";
import { SitesService } from "./features/sites/sites.service.ts";

const FeaturesLayer = SitesHandlers.pipe(
  Layer.provide(SitesService.layer),
  Layer.provide(SitesRepository.layer),
);

export const ApiLayer = HttpApiBuilder.layer(Api).pipe(
  Layer.provide(FeaturesLayer),
);

export const AppLayer = Layer.merge(ApiLayer, AuthLayer);
