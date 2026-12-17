# Nail booking API

NestJS API for nail-salon accounts, technician profiles, private inspiration photos, and appointments. PostgreSQL stores the data. Redis runs reminder and cancellation queues. Images go to S3-compatible storage.

## Requirements

- Node.js 22
- pnpm 10.34.10 (`package.json` pins this version; pnpm 11 cannot install the frozen lockfile)
- PostgreSQL 16 with permission to create the `btree_gist` extension
- Redis 7

Install dependencies from the lockfile:

```bash
pnpm install --frozen-lockfile
```

`pnpm-lock.yaml` is the only lockfile. Do not add `package-lock.json`, `yarn.lock`, or a second pnpm lockfile. The Prisma client is generated into `generated/prisma` and is not committed. Production output is `dist`. The old `dist 2` compile is not used.

`package.json` overrides keep patched releases of `cross-spawn`, `fast-xml-parser` 5.x, `handlebars`, `proxy-addr`, `axios`, `body-parser`, `effect`, `form-data`, `js-yaml` 4.x, `jws` 3.x, and `deepmerge-ts` 7.x. The `deepmerge-ts` override installs 8.0.2, which fixes `GHSA-ggr8-5vv4-36mx`, in place of the 7.1.5 pin from `@prisma/config` 6.19.3. `s3rver` still depends on `fast-xml-parser` 3.x because its XML API is not compatible with the patched 5.x release. PostgreSQL is accessed through Prisma 6. TypeORM, `mysql2`, and a Prisma 7 migration are not used.

`node scripts/check-dependency-patches.mjs` fails if a patched version regresses. It also fails when production audit reports a critical finding, or a high finding that lacks an approved and unexpired exception for that exact advisory id, package version, and dependency path. Pending records in `docs/production-audit-exceptions.md` do not suppress findings. An exception expires on its `expiresOn` UTC date.

## Configuration

Copy `.example.env` to `.env`. Replace every `replace-with-…` value from your secret store. Do not commit `.env` or paste real credentials into logs, issues, or pull requests.

Required names: `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET` (at least 16 characters), `ALLOWED_ORIGINS` (explicit origins, never `*`), `ADMIN_PROVISION_KEY`, `APP_PUBLIC_URL`.

Production also needs `MFA_ENCRYPTION_KEY`, `ADMIN_MFA_REQUIRED=true`, `S3_BUCKET`, `S3_PRIVATE_BUCKET`, and the other `S3_*` names. Leave `SWAGGER_ENABLED` unset or `false` in production so `/api/docs` stays off.

## Local run

```bash
pnpm exec prisma generate
pnpm exec prisma migrate deploy
pnpm run start:dev
```

The API listens on `PORT` (default 3001). Outside production, Swagger is at `/api/docs`.

## Tests

```bash
pnpm exec eslint "{src,apps,libs,test}/**/*.ts"
pnpm exec tsc --noEmit --incremental false
pnpm run build
pnpm exec jest --runInBand
pnpm run test:e2e
```

Jest creates disposable `nail_test_*` databases and drops them afterward. Point `DATABASE_URL` at a maintenance database the tests are allowed to use. Redis must be running for the end-to-end tests.

`scripts/build.sh` stops with a nonzero status if the compile fails.

## Production

1. Build with `pnpm run build` or `scripts/build.sh`.
2. Run `pnpm exec prisma migrate deploy` before starting the new release. Take a backup first. See `docs/database-recovery.md`.
3. Start `node dist/main` with the production environment injected by the host. Do not bake secrets into the image.
4. Confirm `ADMIN_MFA_REQUIRED=true`, explicit `ALLOWED_ORIGINS`, and Swagger disabled.
5. Administrators enroll an authenticator on first sign-in. Technicians and clients can enroll from `POST /auth/mfa/setup`.
6. Image rules are in `docs/storage-and-retention.md`.

Authentication rate limits default to 30 sign-in attempts and 8 recovery attempts per 15 minutes per client address. Suspended and disabled accounts cannot sign in, refresh a session, or use an existing access token. Refresh tokens rotate on use, and reusing an old token revokes that session family.
