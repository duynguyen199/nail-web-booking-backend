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

`deepmerge-ts` is pending. Prisma 6.19.3 is the last Prisma 6 release, and `@prisma/config@6.19.3` pins `deepmerge-ts` 7.1.5. The patched release is 8.0.2, which Prisma 7.10.1 uses. Prisma 7 is not a compatible upgrade for this NestJS application: the client is ESM-only, `prisma-client-js` is being removed, the database URL moves to `prisma.config.ts`, and `PrismaClient` requires a driver adapter. The repository owner has to approve this exception or accept a Prisma 7 migration. This file does not approve it.

```json
{
  "exceptions": [
    {
      "advisoryId": "GHSA-ggr8-5vv4-36mx",
      "package": "deepmerge-ts",
      "installedVersion": "7.1.5",
      "dependencyPath": ".>@prisma/client>prisma>@prisma/config>deepmerge-ts",
      "justification": "Prisma 6.19.3 is the last Prisma 6 release and pins deepmerge-ts 7.1.5. The published fix is deepmerge-ts 8.0.2, used by Prisma 7.10.1. Prisma 7 changes the module format, generator, configuration file, and PrismaClient constructor, so it is not a compatible upgrade.",
      "owner": "repository owner",
      "approvalStatus": "pending",
      "expiresOn": "2027-03-15"
    }
  ]
}
```
