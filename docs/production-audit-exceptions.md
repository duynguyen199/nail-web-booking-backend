# Production audit exceptions

CI fails when `pnpm audit --prod` reports a critical advisory, or a high advisory whose package is not listed here. Moderate and low findings stay visible in the CI log. Do not silence them with `audit-level` or an `.npmrc` ignore.

```json
{
  "exceptions": [
    {
      "module": "deepmerge-ts",
      "severity": "high",
      "installed": "7.1.5",
      "patched": ">=8.0.0",
      "path": "@prisma/client > prisma > @prisma/config",
      "justification": "Prisma 6.19.3 pins deepmerge-ts 7.1.5. The published fix is 8.0.0, which is a new major version of that library. Replacing the pin can break Prisma's configuration loader.",
      "owner": "repository maintainers",
      "reviewBy": "2027-03-15",
      "remediation": "Upgrade Prisma when a release depends on deepmerge-ts 8, then delete this exception."
    }
  ]
}
```
