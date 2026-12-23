import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Output from "alchemy/Output";
import { Config, Effect } from "effect";
import { deployment } from "./access.ts";

// Sites share the dashboard's domain: dash.example.com serves the dashboard
// and garden-journal.example.com a site.
export const addressDomain = deployment.hostname.pipe(
  Config.map((hostname) => hostname.slice(hostname.indexOf(".") + 1)),
);

export const vpsIpv4 = Config.String("VPS_IPV4");

const zoneName = Config.String("DNS_ZONE").pipe(
  Config.orElse(() => addressDomain),
);

export const DnsZone = zoneName.pipe(
  Effect.map((name) => Cloudflare.Zone.Zone.lookup({ name })),
  Effect.orDie,
);

export const DnsToken = Cloudflare.ApiToken.AccountApiToken(
  "DnsToken",
  Effect.gen(function* () {
    const zone = yield* DnsZone;
    return {
      policies: [
        {
          effect: "allow" as const,
          permissionGroups: ["DNS Read" as const, "DNS Write" as const],
          resources: zone.zoneId.pipe(
            Output.map((zoneId) => ({
              [`com.cloudflare.api.account.zone.${zoneId}`]: "*",
            })),
          ),
        },
      ],
    };
  }),
);
