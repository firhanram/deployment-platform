import { Context, DateTime, Duration, Effect, Layer, Option } from "effect";
import { DnsRecords } from "./dns-records.ts";
import {
  AddressInProgress,
  type Domain,
  SiteNotFound,
  toDomain,
} from "./domain.model.ts";
import { DomainsRepository } from "./domains.repository.ts";

const staleAfter = Duration.minutes(2);

export class DomainsService extends Context.Service<
  DomainsService,
  {
    readonly list: Effect.Effect<ReadonlyArray<Domain>>;
    createAddress(
      siteId: string,
    ): Effect.Effect<Domain, SiteNotFound | AddressInProgress>;
  }
>()("domains/DomainsService") {
  static readonly layer = Layer.effect(
    DomainsService,
    Effect.gen(function* () {
      const domains = yield* DomainsRepository;
      const dns = yield* DnsRecords;

      const now = Effect.map(DateTime.now, DateTime.formatIso);

      const createAddress = Effect.fn("DomainsService.createAddress")(
        function* (siteId: string) {
          const slug = yield* domains.siteSlug(siteId);
          if (Option.isNone(slug)) {
            return yield* new SiteNotFound({
              message: "The site does not exist",
            });
          }

          const current = yield* DateTime.now;
          const claimed = yield* domains.claimAddress({
            id: crypto.randomUUID(),
            siteId,
            hostname: `${slug.value}.${yield* dns.domain}`,
            now: DateTime.formatIso(current),
            staleBefore: DateTime.formatIso(
              DateTime.subtractDuration(current, staleAfter),
            ),
          });
          if (Option.isNone(claimed)) {
            const existing = yield* domains.findAddress(siteId);
            if (Option.isSome(existing) && existing.value.status === "ready") {
              return toDomain(existing.value);
            }
            return yield* new AddressInProgress({
              message:
                "The address is already being created. Reload the page in a minute.",
            });
          }

          const row = claimed.value;
          const saved = yield* dns
            .createAddressRecord({ hostname: row.hostname, domainId: row.id })
            .pipe(
              Effect.matchEffect({
                onSuccess: (recordId) =>
                  Effect.flatMap(now, (at) =>
                    domains.markReady(row.id, recordId, at),
                  ),
                onFailure: (error) =>
                  Effect.flatMap(now, (at) =>
                    domains.markFailed(row.id, error.message, at),
                  ),
              }),
            );
          return toDomain(saved);
        },
      );

      return DomainsService.of({
        list: Effect.map(domains.list, (rows) => rows.map(toDomain)),
        createAddress,
      });
    }),
  );
}
