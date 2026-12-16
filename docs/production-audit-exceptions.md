# Production audit exceptions

CI fails when `pnpm audit --prod` reports a critical advisory, or a high advisory that does not have an approved, unexpired exception for that exact advisory. Moderate and low findings stay visible in the CI log. Do not silence them with `audit-level` or an `.npmrc` ignore.

An exception suppresses one advisory only. A new advisory for the same package, a different installed version, or a different dependency path is a separate finding and is not covered.

Each exception must include:

- `advisoryId`: the GitHub advisory id, such as `GHSA-ggr8-5vv4-36mx`
- `package`: the affected package name
- `installedVersion`: the installed version this decision covers
- `dependencyPath`: the production path from `pnpm audit`, exactly as reported. Separate more than one path with ` | `
- `justification`: why a compatible upgrade is not available
- `owner`: who is responsible for the decision
- `approvalStatus`: `pending` or `approved`. Only `approved` can suppress the advisory. Adding a record does not approve it.
- `expiresOn`: the UTC calendar date on which the exception expires. CI rejects it on that date and after.

There is no production exception in effect. `GHSA-ggr8-5vv4-36mx` affected `deepmerge-ts` 7.1.5 through `.>@prisma/client>prisma>@prisma/config>deepmerge-ts`. Prisma 6.19.3 is still the Prisma release this API uses, and `@prisma/config@6.19.3` declares `deepmerge-ts` 7.1.5. The published fix starts at `deepmerge-ts` 8.0.0. The lockfile override `deepmerge-ts@>=7.0.0 <8.0.0` installs 8.0.2. `@prisma/config` only imports the named `deepmerge` function and uses it to merge plain configuration objects. That export and that call shape are still present in 8.0.2. The 8.0 breaking changes are Map merging, renamed custom-merge types, and a `deepmergeInto` mutation fix. Prisma config objects are plain records, so those changes do not apply here.

Prisma 7 was reviewed and not adopted. `@prisma/config@7.10.1` is the first 7.x config release that depends on `deepmerge-ts` 8.0.2; 7.10.0 still pins 7.1.5. Moving this application to Prisma 7 would be a breaking migration:

- `@prisma/client` 7 is ESM-only. This NestJS build imports the generated client from CommonJS TypeScript.
- The `prisma-client-js` generator is being removed in favor of `prisma-client`.
- The datasource URL moves out of `schema.prisma` into `prisma.config.ts`.
- `PrismaClient` requires a driver adapter such as `@prisma/adapter-pg`.
- The Prisma 7 CLI no longer loads `.env` by itself.
- The Prisma 7 CLI depends on `mysql2`, which this PostgreSQL API removed.
- The `prisma` CLI `latest` tag is `8.0.0-rc.43`, and `@prisma/client` `latest` is 7.10.1. Neither is a same-major upgrade from 6.19.3.

The override removes the production finding, so this file does not approve an exception for it.

```json
{
  "exceptions": []
}
```
