# Database backup, restore, and migration recovery

PostgreSQL is the system of record for users, bookings, and audit logs. Redis holds short-lived queues and can be rebuilt. Do not treat Redis as a backup of appointments.

## Backup

Use the connection string from the secret store. Do not print it.

```bash
DATABASE_URL="postgresql://…" scripts/postgres-backup.sh /var/backups/nail-booking.dump
```

Take a backup before every production migration. Keep the dump outside the application host. The custom format from `pg_dump` includes historical appointments and `AdminAuditLog` rows. Restore strips `SET transaction_timeout`, which newer client tools emit and PostgreSQL 16 does not accept.

## Restore

Restore into an empty database, never over a live one.

```bash
createdb nail_booking_restore
DATABASE_URL="postgresql://…/nail_booking_restore" scripts/postgres-restore.sh /var/backups/nail-booking.dump
```

Check that `Appointment` and `AdminAuditLog` still have their rows before pointing the application at the restored database. Audit rows stay when an administrator account is deleted. Appointment rows stay when a reported design is removed.

## Migrations

Apply with:

```bash
pnpm exec prisma migrate deploy
```

Migrations are forward-only. `migrate deploy` does not roll back a finished migration. To recover:

1. Stop the application so it stops writing.
2. Restore the backup taken before the migration into a new database.
3. Point `DATABASE_URL` at that database.
4. Start the application on the previous release.

If a migration fails halfway, fix the database from the backup rather than editing a migration that already ran in production. New SQL belongs in a new migration.

`20261216040000_booking_reliability` installs `btree_gist` and the appointment overlap constraint. `20261216060000_audit_log_retention` keeps audit rows when a user is deleted. `20261216070000_mfa` adds optional authenticator columns and does not change existing passwords or bookings.
