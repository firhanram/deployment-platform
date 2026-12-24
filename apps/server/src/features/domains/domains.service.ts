import {
  type AgentDomains,
  DomainNotFound,
  type DomainReport,
} from "@dp/agent-api";
import { Context, DateTime, Duration, Effect, Layer, Option } from "effect";
import { type DnsRecordFailed, DnsRecords } from "./dns-records.ts";
import {
  AddressInProgress,
  type CreateDomainInput,
  type Domain,
  DomainAlreadyUsed,
  DomainCannotRetry,
  type DomainRow,
  InvalidDomainName,
  SiteNotFound,
  toDomain,
  validateDomainName,
} from "./domain.model.ts";
import { DomainsRepository } from "./domains.repository.ts";

const staleAfter = Duration.minutes(2);

const siteNotFound = () =>
  new SiteNotFound({ message: "The site does not exist" });

const domainNotFound = (id: string) =>
  new DomainNotFound({ message: `No custom domain has the id "${id}"` });

export class DomainsService extends Context.Service<
  DomainsService,
  {
    readonly domain: Effect.Effect<string>;
    readonly list: Effect.Effect<ReadonlyArray<Domain>>;
    createAddress(
      siteId: string,
    ): Effect.Effect<Domain, SiteNotFound | AddressInProgress>;
    create(
      input: CreateDomainInput,
    ): Effect.Effect<
      Domain,
      InvalidDomainName | DomainAlreadyUsed | SiteNotFound
    >;
    remove(id: string): Effect.Effect<Domain, DomainNotFound>;
    retry(
      id: string,
    ): Effect.Effect<Domain, DomainNotFound | DomainCannotRetry>;
    readonly forAgent: Effect.Effect<AgentDomains>;
    report(
      id: string,
      report: DomainReport,
    ): Effect.Effect<void, DomainNotFound>;
    deleteRecordsOfSite(siteId: string): Effect.Effect<void, DnsRecordFailed>;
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
          if (Option.isNone(slug)) return yield* siteNotFound();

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
            .createRecord({
              hostname: row.hostname,
              domainId: row.id,
              kind: "address",
            })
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

      // A failed record is saved on the domain, so it is shown with Try again
      // instead of failing the request that added the domain.
      const createCustomRecord = Effect.fn("DomainsService.createCustomRecord")(
        function* (row: DomainRow) {
          const { id, hostname } = row;
          const recordId = yield* dns
            .createRecord({ hostname, domainId: id, kind: "custom" })
            .pipe(
              Effect.map(Option.some),
              Effect.catch((error) =>
                domains
                  .markRecordFailed(id, error.message)
                  .pipe(Effect.as(Option.none<string>())),
              ),
            );
          if (Option.isSome(recordId)) {
            const saved = yield* domains.saveRecord(id, recordId.value);
            // The agent removed the domain before the record was saved, so
            // nothing else would ever delete it.
            if (Option.isNone(saved)) {
              yield* dns
                .deleteRecord({ recordId: recordId.value, hostname })
                .pipe(Effect.ignore);
              return row;
            }
          }
          return Option.getOrElse(yield* domains.findCustom(id), () => row);
        },
      );

      const create = Effect.fn("DomainsService.create")(function* (
        input: CreateDomainInput,
      ) {
        const zone = yield* dns.domain;
        const name = "main" in input ? zone : input.name.trim().toLowerCase();
        if (!("main" in input)) {
          const nameError = validateDomainName(name, zone);
          if (nameError) {
            return yield* new InvalidDomainName({ message: nameError });
          }
        }
        const hostname = "main" in input ? zone : `${name}.${zone}`;
        const created = yield* domains.insertCustom({
          id: crypto.randomUUID(),
          siteId: input.siteId,
          name,
          hostname,
          now: yield* now,
        });
        if (Option.isSome(created)) {
          return toDomain(yield* createCustomRecord(created.value));
        }
        if (!(yield* domains.siteExists(input.siteId))) {
          return yield* siteNotFound();
        }
        return yield* new DomainAlreadyUsed({
          message:
            "main" in input
              ? `${hostname} is already used by a site. Remove it there first.`
              : `${hostname} is already used. Choose another name.`,
        });
      });

      const remove = Effect.fn("DomainsService.remove")(function* (id: string) {
        const removing = yield* domains.markRemoving(id);
        if (Option.isNone(removing)) return yield* domainNotFound(id);
        return toDomain(removing.value);
      });

      const retry = Effect.fn("DomainsService.retry")(function* (id: string) {
        const retried = yield* domains.retryCustom(id);
        if (Option.isSome(retried)) {
          if (retried.value.dnsRecordId !== null)
            return toDomain(retried.value);
          return toDomain(yield* createCustomRecord(retried.value));
        }
        const existing = yield* domains.findCustom(id);
        if (Option.isNone(existing)) return yield* domainNotFound(id);
        return yield* new DomainCannotRetry({
          message: `${existing.value.hostname} has not failed, so there is nothing to try again`,
        });
      });

      const report = Effect.fn("DomainsService.report")(function* (
        id: string,
        domainReport: DomainReport,
      ) {
        const existing = yield* domains.findCustom(id);
        // A removal reported again after a lost response finds no row, which
        // is the outcome the agent wants.
        if (domainReport.status !== "removed" && Option.isNone(existing)) {
          return yield* domainNotFound(id);
        }
        if (
          domainReport.status === "removed" &&
          Option.isSome(existing) &&
          existing.value.status === "removing" &&
          existing.value.dnsRecordId !== null
        ) {
          const { id: domainId, hostname, dnsRecordId } = existing.value;
          // The row stays until the record is gone, and the agent reports the
          // removal again on its next pass, which retries the deletion.
          const deleted = yield* dns
            .deleteRecord({ recordId: dnsRecordId, hostname })
            .pipe(
              Effect.as(true),
              Effect.catch((error) =>
                domains
                  .markRemovalFailed(domainId, error.message)
                  .pipe(Effect.as(false)),
              ),
            );
          if (!deleted) return;
        }
        yield* domains.applyReport(id, domainReport);
      });

      const deleteRecordsOfSite = Effect.fn(
        "DomainsService.deleteRecordsOfSite",
      )(function* (siteId: string) {
        const records = yield* domains.recordsOfSite(siteId);
        yield* Effect.forEach(records, dns.deleteRecord, {
          concurrency: "unbounded",
          discard: true,
        });
      });

      return DomainsService.of({
        domain: dns.domain,
        list: Effect.map(domains.list, (rows) => rows.map(toDomain)),
        createAddress,
        create,
        remove,
        retry,
        forAgent: Effect.map(domains.listForAgent, (list) => ({
          domains: list,
        })),
        report,
        deleteRecordsOfSite,
      });
    }),
  );
}
