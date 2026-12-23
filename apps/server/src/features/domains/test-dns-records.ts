import { Effect, Layer } from "effect";
import {
  type AddressRecord,
  DnsRecords,
  deleteFailed,
  failed,
  type SavedRecord,
} from "./dns-records.ts";
import { DomainsRepository } from "./domains.repository.ts";
import { DomainsService } from "./domains.service.ts";

// Behaves like Cloudflare's zone: a name that already has a record is refused.
export class FakeDnsRecords {
  readonly records = new Map<string, string>();
  failures = 0;
  private created = 0;

  readonly service = DnsRecords.of({
    domain: Effect.succeed("example.com"),
    createAddressRecord: ({ hostname }: AddressRecord) =>
      Effect.suspend(() => {
        if (this.failures > 0) {
          this.failures--;
          return Effect.fail(failed("Cloudflare did not answer"));
        }
        if (this.records.has(hostname)) {
          return Effect.fail(failed("a record with this name already exists"));
        }
        const id = `record-${++this.created}`;
        this.records.set(hostname, id);
        return Effect.succeed(id);
      }),
    deleteRecord: ({ recordId, hostname }: SavedRecord) =>
      Effect.suspend(() => {
        if (this.failures > 0) {
          this.failures--;
          return Effect.fail(
            deleteFailed(hostname)("Cloudflare did not answer"),
          );
        }
        for (const [name, id] of this.records) {
          if (id === recordId) this.records.delete(name);
        }
        return Effect.void;
      }),
  });
}

export const testDomainsLayer = (dns = new FakeDnsRecords()) =>
  DomainsService.layer.pipe(
    Layer.provide([
      DomainsRepository.layer,
      Layer.succeed(DnsRecords, dns.service),
    ]),
  );
