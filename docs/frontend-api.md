# Nail booking API

Generated from the running Swagger document at `/api/docs`. Interactive docs: `GET /api/docs`. Machine-readable spec: `docs/openapi.json`.

The API base URL is the server origin. Send JSON unless an endpoint says `multipart/form-data`. Authenticated routes use `Authorization: Bearer <accessToken>`.

## Global responses

| Status | When |
| --- | --- |
| 400 | The body or query fails validation, the time is outside working hours, or the design does not match the service. |
| 401 | The access token is missing or invalid. |
| 403 | The signed-in role cannot perform the action, or the account is inactive or unverified. |
| 404 | The user, design, appointment, image, or report does not exist. |
| 409 | The time is already booked, a reschedule request conflicts with another pending proposal, the report is already resolved, or a unique value already exists. |
| 429 | Sign-in, account recovery, or reschedule requests were sent too many times from the same client. |

Validation errors look like `{ "statusCode": 400, "message": ["field must be a UUID"], "error": "Bad Request" }`. A booking conflict looks like `{ "statusCode": 409, "message": "This time is already booked", "error": "Conflict" }`.

## Authentication

Register with `POST /auth/register` or `POST /auth/signup`. The same body works for both. A verification email is sent when SMTP is configured. `POST /auth/verify-email` with `{ "token" }` activates the account. `POST /auth/signin` accepts `{ "username", "password" }` where username may be the email. The next section describes every authenticator response. Send the access token on later requests. `POST /auth/refresh` with `{ "refreshToken" }` rotates it. Reusing the previous refresh token returns 401 and revokes that session family. `POST /auth/logout` revokes that refresh token. `POST /auth/logout-all` revokes every session for the caller. A suspended or disabled account cannot sign in, refresh, or use an existing access token.

## Authenticator enrollment and sign-in

Authenticator codes are 6 digits from an RFC 6238 authenticator (SHA1, 30-second period). The server accepts the previous, current, and next step. Recovery codes are separate: eight single-use codes in the form `AB2CD-EF3GH`, returned only by enrollment and regeneration, and stored as hashes. `otpauthUrl` uses the issuer `NailBooking` and the account username. Show the secret once, from `secret` or by letting the user scan `otpauthUrl`. Do not store the secret in the browser after enrollment. An `mfaToken` expires after 5 minutes and cannot be sent as an access token.

`user.mfaEnabled` is `true` after enrollment. Administrators must enroll when `ADMIN_MFA_REQUIRED=true`, and in production unless that variable is `false`. Technicians and clients enroll only if they choose to.

### Administrator first sign-in

`POST /auth/signin` with `{ "username", "password" }` returns 200 and no session:

```json
{
  "mfaSetupRequired": true,
  "mfaToken": "setup-token",
  "secret": "BASE32SECRET",
  "otpauthUrl": "otpauth://totp/NailBooking:admin?secret=BASE32SECRET&issuer=NailBooking&algorithm=SHA1&digits=6&period=30"
}
```

The user adds the account to an authenticator app, then `POST /auth/mfa/enable` with `{ "mfaToken", "code" }`. A correct code returns the normal session plus eight single-use recovery codes. Show the codes once and do not expect a later read endpoint to return them:

```json
{
  "accessToken": "access-token",
  "refreshToken": "refresh-token",
  "expiresIn": 900,
  "user": { "id": "user-id", "role": "ADMIN", "mfaEnabled": true },
  "recoveryCodes": ["AB2CD-EF3GH", "JK4LM-NP5QR"]
}
```

`user` also includes the usual public profile fields. A wrong or expired setup token returns 401 `{ "statusCode": 401, "message": "Invalid authenticator setup" }` or `{ "message": "Invalid authenticator token" }`. A wrong code returns 401 `{ "message": "Invalid authenticator code" }`. Ask the user to sign in again if the setup token expired.

### Later sign-in when an authenticator is enabled

`POST /auth/signin` returns 200:

```json
{ "mfaRequired": true, "mfaToken": "challenge-token" }
```

`POST /auth/mfa/verify` with `{ "mfaToken", "code" }` returns the same session shape as enrollment, without a new `recoveryCodes` list. `code` may be the six-digit authenticator code or one unused recovery code such as `AB2CD-EF3GH`. A recovery code is accepted once. Using it again returns 401 `{ "message": "Invalid authenticator code" }`. An expired challenge returns 401 `{ "message": "Invalid authenticator token" }`. Start again at `POST /auth/signin`.

`POST /auth/mfa/recovery-codes` with the access token and `{ "password", "code" }` deletes every previous recovery code and returns `{ "recoveryCodes": ["....."] }`. `code` is the current authenticator code or one unused recovery code. A wrong password or code returns 401 `{ "message": "Invalid password or authenticator code" }`. This route is limited separately from email recovery, at 8 attempts per 15 minutes per client address (`AUTH_MFA_RECOVERY_MAX`).

### Optional client and technician enrollment

Sign in normally first. The response includes `accessToken` while `mfaEnabled` is false. Then `POST /auth/mfa/setup` with `Authorization: Bearer <accessToken>` returns `{ "mfaToken", "secret", "otpauthUrl" }`. Finish with `POST /auth/mfa/enable` as above. Calling setup again after enrollment returns 400 `{ "message": "Authenticator is already enabled" }`.

`POST /auth/mfa/disable` with the access token and `{ "password", "code" }` turns MFA off, deletes recovery codes, and revokes every session for that user. `code` may be the authenticator code or an unused recovery code. The response is the public user with `mfaEnabled: false`. The user must sign in again. An administrator returns 403 `{ "message": "Administrators must keep MFA enabled" }` while administrator MFA is required. A wrong password or code returns 401 `{ "message": "Invalid password or authenticator code" }`.

### Account recovery

`POST /auth/forgot-password` with `{ "email" }` returns 204 whether or not the email exists. The message contains a link to `APP_PUBLIC_URL/reset-password?token=...`. The token expires after one hour. `POST /auth/reset-password` with `{ "token", "password" }` returns 204, revokes refresh sessions, and leaves MFA enabled. The authenticator secret and unused recovery codes stay valid, so the next sign-in still returns `mfaRequired`. An invalid or used token returns 401.

Changing the client email with `PATCH /profiles/me/client` stores the address in lowercase. When the address is different, `emailVerifiedAt` is cleared and `emailVerified` becomes false. The request does not send a verification message and does not change MFA. Call `POST /auth/resend-verification` with the new address, then `POST /auth/verify-email`. Until that succeeds, sign-in returns 403 `{ "message": "Email is not verified" }`. Profile fields that the request omits, including `fullName` and the other preference keys, stay as they were. A preference object is merged: omitted keys are kept, and a key that is sent replaces only that key.

`POST /auth/resend-verification` with `{ "email" }` returns 204. `POST /auth/verify-email` with `{ "token" }` returns the public user. An unverified account that tries to sign in receives 403 `{ "message": "Email is not verified" }`.

Sign-in is limited to 30 attempts per 15 minutes per client address. Verification, resend, forgot-password, and reset-password share a limit of 8 attempts per 15 minutes. Both return 429 `{ "message": "Too many requests" }`. The address is the connection address, not `X-Forwarded-For`.

A suspended or disabled account receives 403 `{ "message": "Account is not active" }` from sign-in, refresh, and routes that require the access token. `POST /auth/mfa/enable` still requires a 6-digit authenticator code. `POST /auth/mfa/verify`, `POST /auth/mfa/disable`, and `POST /auth/mfa/recovery-codes` accept either that code or an 11-character recovery code.

## Designs, inspiration, offerings, and discovery

`GET /portfolio/{techUserId}/portfolio` stays public and now returns only designs that are published, public, and not deleted. A new upload is published and public, so existing portfolios stay visible. Draft, private, and archived designs are returned by `GET /designs/mine` with the technician’s access token. The technician Looks screen needs that route to show drafts.

`PATCH /designs/{id}` updates `name`, `description`, `shape`, `length`, `colors`, `technique`, `finish`, `style`, `occasion`, `publication` (`DRAFT`, `PUBLISHED`, `ARCHIVED`), and `audience` (`PUBLIC`, `PRIVATE`). Shape, length, colors, technique, finish, style, and occasion are stored lowercase. `POST /designs/{id}/publish` and `POST /designs/{id}/archive` set the publication. `DELETE /designs/{id}` sets `deletedAt` and hides the design. The row stays so an appointment can keep `portfolioImageId`; the booked price, duration, and service name are not rewritten.

`PATCH /designs/{id}/photos` takes `{ "photoIds": ["..."], "coverPhotoId": "..." }`. `photoIds` must list every photo on that design once, in display order. The cover updates `url` and `key` on the design, which is how the existing cover check keeps working. Another technician receives 403.

`GET /designs` is public. Query `color`, `shape`, `length`, and `category` combine with AND. `category` matches the catalog service name or its category name. `sort` is `newest` (default), `oldest`, `price_asc`, or `price_desc`. `page` defaults to 1 and `limit` defaults to 12, with a maximum of 50. The body is `{ data, total, page, limit, totalPages }`. Only published public designs are included.

`GET /images/inspiration?page&limit` lists the signed-in client’s private inspiration images, newest first. The same rows are stored for every device. `POST /images/{id}/shares` with `{ "technicianId" }` grants that approved technician access. The object stays `PRIVATE`; it is not given a public URL. `GET /images/inspiration/shared` lists images shared with the signed-in technician. `DELETE /images/{id}/shares/{technicianId}` revokes that grant. Another client, or a technician who was not selected, receives 403 on `GET /images/{id}` and `GET /images/{id}/content`.

`PATCH /services/technician/{id}` changes that technician’s `price`, `durationMinutes`, or `isActive`. `DELETE /services/technician/{id}` unlinks designs and removes the offering. Appointment rows keep the snapshotted `serviceName`, `price`, and `durationMinutes`. Creating, updating, or deleting a catalog `Service` stays administrator-only.

`nailPreferences` accepts `shapes`, `lengths`, `colors`, `notes`, `location`, `budget`, `occasion`, `style`, and `finish`. Omitted preference keys and the rest of the profile are preserved.

Roles are `CLIENT`, `NAIL_TECH`, and `ADMIN`. A technician is bookable only when `accountStatus` is `ACTIVE` and `technicianStatus` is `APPROVED`.

## Booking, scheduling, and pricing

`techId` stored on appointments, availability, prices, and designs is the technician user id. Requests may send a profile id. Responses return the user id.

`GET /slots?techId&serviceId&date&portfolioImageId` is public. `date` is the technician local `YYYY-MM-DD`. The response includes `price`, `durationMinutes`, `currency`, `bufferMinutes`, `timeZone`, `closed` (`holiday`, `vacation`, or null), and `availableSlots` of `{ "startAt", "endAt" }`. Starts fall on `BOOKING_INCREMENT_MINUTES` (default 15) and on the instant a reserved cleaning period ends. A slot that ends exactly at closing is included. An existing appointment keeps the `bufferMinutes` stored on that appointment, even if the technician later changes the default.

`POST /appointment` requires a client or administrator token.

```json
{
  "clientId": "user-id",
  "techId": "user-id-or-profile-id",
  "serviceId": "catalog-service-id",
  "portfolioImageId": "design-id",
  "startAt": "2026-12-21T16:00:00.000Z",
  "reason": "Gel manicure"
}
```

The saved appointment includes `serviceName`, `price`, `durationMinutes`, `currency`, `bufferMinutes`, `technicianServiceId`, and `portfolioImageId`. Those fields stay when the offering price changes. Use them instead of the live catalog service.

Lifecycle: `PATCH /appointment/:id/confirm`, `PATCH /appointment/:id/deny` with `{ "reason" }`, `POST /appointment/:id/cancel` with optional `{ "reason" }`, `POST /appointment/:id/reschedule` with `{ "startAt" }`, `POST /appointment/:id/checkin`, `PATCH /appointment/:id/complete`. Status values are `PENDING`, `CONFIRMED`, `DENIED`, `CANCELLED`, `RESCHEDULED`, `CHECKED_IN`, `COMPLETED`, and `NO_SHOW`. `DENIED` is the declined state. Confirm and deny change a pending visit only when that update still matches `PENDING`. A competing confirm, deny, cancel, or reschedule loses with 409 and does not send a second decision notification. A client can cancel or reschedule a confirmed appointment only when it starts at least the configured notice hours later. The production default for both notice windows is 24 hours. A pending request that moves the visit later by at least `DELAY_WAIVER_MINUTES` (default 10) lets the client cancel or choose another time inside that window. An earlier proposed time, a shorter delay, and an expired request do not waive the notice. Check-in is allowed from `CHECKIN_EARLY_MINUTES` before the start until the late threshold after it, and only for the client or an administrator. A second check-in returns 409. Completion is allowed for the assigned technician or an administrator, and only after the visit has started. A future confirmed visit stays confirmed.

A booked design must belong to that technician, be published, be public, not be deleted, and be linked to the active service on the request. An appointment that already saved the design keeps it after the design is archived or deleted. Client reschedule copies the price, duration, and design onto the new pending visit and moves appointment reference images onto that visit in the same transaction. Those images stay private. `GET /images/appointments/:appointmentId` lists them for the client, the assigned technician, or an administrator. The bytes stay on `GET /images/:id/content`.

The reminder text uses the technician profile time zone, not a bare UTC timestamp. Its link is `{FRONTEND_URL}/checkin/{appointmentId}`, the signed-in check-in page. That page and the visit page both check in with `POST /appointment/:id/checkin`.

`GET /appointment/:id/eligibility` returns the server clock and the check-in window for the client, the assigned technician, or an administrator. The fields are `canCheckIn`, `checkInOpensAt`, `checkInClosesAt`, `checkInUnavailableReason`, `serverTime`, `technicianTimeZone`, `canCancel`, `cancelUnavailableReason`, `cancellationNoticeWaived`, `canReschedule`, `rescheduleUnavailableReason`, and `rescheduleNoticeWaived`. The same fields are added to each appointment in `GET /appointment`. Check-in opens `CHECKIN_EARLY_MINUTES` before the start, 30 by default, and stays open through the closing instant. A second check-in returns 409.

Accepting a reschedule request still returns the request. The response also includes `replacementAppointmentId`, the new confirmed visit. The earlier fields are unchanged.

Notification routes require a bearer token. `GET /notification` returns `{ items, unreadCount, nextCursor }` for the signed-in user. `cursor`, `limit`, and `unread=true` are optional. `GET /notification/unread-count` returns `{ unreadCount }`. `POST /notification/read-all` marks that user's notifications read. `PATCH /notification/:id/read` and `DELETE /notification/:id` work only for the owner, or for an administrator. `GET /notification/:userId` returns that user's page only when the caller is that user or an administrator. `GET /notification/admin` and `POST /notification` are administrator-only. A client or technician cannot list another account's notifications.

Each stored notification payload includes `eventType`, `occurredAt`, and, when the notice is about a visit, `appointmentId`. A reschedule notice also includes `rescheduleRequestId`. The client can open `/client/appointments/{appointmentId}` or, for a reminder, `/checkin/{appointmentId}`.

The Socket.IO connection must send the access token as `auth.token` or as `Authorization: Bearer`. The server joins that socket only to the user's own room. An unauthenticated socket, an expired token, a suspended account, or a user with no live refresh session is disconnected. Logout disconnects that user's sockets. The existing event name `notification:{userId}` is still emitted, and only to that room. `notification.read` carries `{ userId, ids, readAt, all }` so another device can update the same read state.

`GET /admin/notification-outbox` lists supported outbox rows that exhausted five attempts. `POST /admin/notification-outbox/:id/replay` lets an administrator send one of those rows again. Reference photos cannot be uploaded to a cancelled, completed, declined, no-show, or already rescheduled appointment.

A technician does not move a confirmed appointment with `POST /appointment/:id/reschedule`. That call returns 400. The technician sends a request under `/appointment-reschedule`, and the original time stays reserved until the client accepts. Accepting creates a new `CONFIRMED` appointment with the same service name, price, duration, currency, buffer, and design. Declining, withdrawing, or expiring leaves the original appointment unchanged. A request expires at the earlier of the response window and the proposed start, so it cannot be accepted once that start has arrived. A confirmed appointment with a later delay can still be accepted after the original end, until that proposed start. Accepting at or after `proposedStartAt` returns 409, marks the request `EXPIRED`, and leaves the original appointment in place. Check-in, cancellation, completion, a no-show, or any other resolution cannot be accepted; the request is closed and the appointment stays as it is. If the proposed time was taken, the request becomes `SUPERSEDED`, the original appointment stays, and the technician can send a replacement while the original visit has not ended. A client who wants a different time still uses `POST /appointment/:id/reschedule`, which supersedes the pending request. No-show protection follows the effective closure, not the time a worker later writes the row. Expiration uses `expiresAt`. Withdrawal, decline, and supersession use the earlier of that action and `expiresAt`. A later delay that was still open at the original start is not a no-show. A request whose deadline passed before the original start does not protect the client, even when the worker records it afterward. An earlier proposal does not prevent a no-show. Accepting cancels the old reminder and no-show jobs and schedules them for the new visit. Closing a later delay that covered the original start also cancels those original jobs.

## Reported designs and audit names

`POST /design-reports` body is `{ "designId", "reason" }`. `reason` is 10 to 500 characters. `GET /admin/design-reports` stays successful after the design is deleted. A removed design is returned with `status: "REMOVED"`, `designAvailable: false`, and the saved `designUrl`, `designKey`, `techId`, and `portfolioImageId`.

```json
{
  "data": [
    {
      "id": "report-id",
      "portfolioImageId": "design-id",
      "designUrl": "https://example.com/remove.jpg",
      "designKey": "portfolio/remove.jpg",
      "techId": "technician-user-id",
      "designAvailable": false,
      "reporterId": "client-user-id",
      "reporterUsername": "client_admin",
      "reason": "This photo is not a nail design.",
      "status": "REMOVED",
      "createdAt": "2026-12-15T20:00:00.000Z",
      "resolvedAt": "2026-12-15T20:05:00.000Z"
    }
  ],
  "page": 1,
  "limit": 20,
  "total": 1,
  "totalPages": 1
}
```

`GET /admin/audit-logs` includes the administrator and, when the action concerns a person, the target user. Ids and names are both present.

```json
{
  "id": "audit-id",
  "actorId": "admin-user-id",
  "actorUsername": "studio_admin",
  "actorName": "Studio Admin",
  "action": "DESIGN_REMOVED",
  "targetType": "PortfolioImage",
  "targetId": "design-id",
  "targetUserId": "technician-user-id",
  "targetUsername": "tech_admin",
  "targetName": "North Studio",
  "metadata": {
    "reportId": "report-id",
    "techId": "technician-user-id"
  },
  "createdAt": "2026-12-15T20:05:00.000Z"
}
```

`actorName` and `targetName` use the client full name, then the technician business name, then the username. Deleting the acting account leaves the audit row. `actorId` stays the id recorded at the time, with the saved username and name. A working period may cross midnight (`22:00-02:00`). The portion after midnight is offered on the next local date. A local time skipped by daylight saving is rejected. A repeated local time uses the earlier instant. Availability and appointments parse instants with the same function, and both use these working windows.

## Endpoints

### GET /admin/audit-logs


Authentication: Bearer access token.
Tag: admin.

Parameters:

- `query` `action` (string, optional)
- `query` `page` (number, optional)
- `query` `limit` (number, optional)

Responses:

- 200: Administrative audit log. Each row includes actorId with actorUsername and actorName, and targetUserId with targetUsername and targetName when the action concerns a user.
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### GET /admin/design-reports


Authentication: Bearer access token.
Tag: admin.

Parameters:

- `query` `status` (OPEN | DISMISSED | REMOVED, optional)
- `query` `page` (number, optional)
- `query` `limit` (number, optional)

Responses:

- 200: Reported portfolio designs. A removed design stays in the list with status REMOVED, designAvailable false, and the saved design url.
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /admin/design-reports/{id}/dismiss


Authentication: Bearer access token.
Tag: admin.

Parameters:

- `path` `id` (string, required)

Responses:

- 200: Report dismissed and the design kept
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /admin/design-reports/{id}/remove


Authentication: Bearer access token.
Tag: admin.

Parameters:

- `path` `id` (string, required)

Responses:

- 200: Reported design removed
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### GET /admin/service-categories


Authentication: Bearer access token.
Tag: admin.

Parameters:

- `query` `q` (string, optional)
- `query` `page` (number, optional)
- `query` `limit` (number, optional)

Responses:

- 200: Service categories
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /admin/service-categories


Authentication: Bearer access token.
Tag: admin.

Request (application/json):

```json
{
  "name": "Gel",
  "description": "Gel manicure and extensions"
}
```
- `name` (string, required)
- `description` (string, optional)

Responses:

- 200: Service category created
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### PATCH /admin/service-categories/{id}


Authentication: Bearer access token.
Tag: admin.

Parameters:

- `path` `id` (string, required)

Request (application/json):

```json
{
  "name": "Gel nails"
}
```
- `name` (string, optional)
- `description` (string, optional)
- `isActive` (boolean, optional)

Responses:

- 200: Service category updated
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### DELETE /admin/service-categories/{id}


Authentication: Bearer access token.
Tag: admin.

Parameters:

- `path` `id` (string, required)

Responses:

- 200: Unused service category deleted
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### PATCH /admin/services/{id}/category


Authentication: Bearer access token.
Tag: admin.

Parameters:

- `path` `id` (string, required)

Request (application/json):

```json
{
  "categoryId": "550e8400-e29b-41d4-a716-446655440000"
}
```
- `categoryId` (object, required)

Responses:

- 200: Catalog service assigned to a category
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /admin/technicians/{id}/approve


Authentication: Bearer access token.
Tag: admin.

Parameters:

- `path` `id` (string, required)

Request (application/json):

```json
{
  "note": "Portfolio did not match the application"
}
```
- `note` (string, optional)

Responses:

- 200: Nail technician approved
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /admin/technicians/{id}/reject


Authentication: Bearer access token.
Tag: admin.

Parameters:

- `path` `id` (string, required)

Request (application/json):

```json
{
  "note": "Portfolio did not match the application"
}
```
- `note` (string, optional)

Responses:

- 200: Nail technician rejected
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### GET /admin/users


Authentication: Bearer access token.
Tag: admin.

Parameters:

- `query` `q` (string, optional) — Match username, email, or phone
- `query` `role` (CLIENT | NAIL_TECH | ADMIN, optional)
- `query` `accountStatus` (ACTIVE | SUSPENDED | DISABLED, optional)
- `query` `technicianStatus` (PENDING | APPROVED | REJECTED | SUSPENDED, optional)
- `query` `page` (number, optional)
- `query` `limit` (number, optional)

Responses:

- 200: Paginated user search for administrators
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /admin/users/{id}/reactivate


Authentication: Bearer access token.
Tag: admin.

Parameters:

- `path` `id` (string, required)

Request (application/json):

```json
{
  "note": "Portfolio did not match the application"
}
```
- `note` (string, optional)

Responses:

- 200: Account reactivated
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /admin/users/{id}/suspend


Authentication: Bearer access token.
Tag: admin.

Parameters:

- `path` `id` (string, required)

Request (application/json):

```json
{
  "note": "Portfolio did not match the application"
}
```
- `note` (string, optional)

Responses:

- 200: Account suspended and sessions revoked
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /appointment

Book a technician. techId is the technician user id or profile id and is stored as the user id. Price, duration, currency, service name, and design are snapshotted.

Authentication: Bearer access token.
Tag: Appointment.

Request (application/json):

```json
{
  "clientId": "bba083a7-3014-419a-b8ed-dec3033ca305",
  "techId": "d47c3ff5-c0f9-48ee-83ec-8830d7f7282f",
  "serviceId": "1413fa94-b292-4b02-8ab0-4f03942f72a9",
  "startAt": "2025-10-12T10:00:00.000Z",
  "reason": "Full manicure with nail art"
}
```

```json
{
  "clientId": "string",
  "techId": "string",
  "serviceId": "string",
  "startAt": "2025-10-12T10:00:00.000Z",
  "reason": "Full manicure with nail art and cuticle treatment"
}
```
- `clientId` (string, required)
- `techId` (string, required)
- `serviceId` (string, required)
- `startAt` (string, required) — Start time of the appointment (must fit within availability)
- `reason` (string, optional) — Optional note or reason for booking (e.g., "Full manicure with nail art")
- `portfolioImageId` (string, optional) — Portfolio design to book. It must belong to the technician and be linked to the selected service.

Responses:

- 201: Pending appointment with price and duration snapshots
- 409: The technician is already booked for that time
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### GET /appointment

Each appointment includes the server-calculated fields from `GET /appointment/:id/eligibility`.

Authentication: Bearer access token.
Tag: Appointment.

Parameters:

- `query` `status` (string, optional)
- `query` `from` (string, optional)
- `query` `to` (string, optional)

Responses:

- 200:
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /appointment/{id}/cancel

Cancel a pending or confirmed appointment. A client must cancel a confirmed appointment before the notice window, unless a pending request moves the visit later by at least `DELAY_WAIVER_MINUTES`. Moving the visit earlier does not waive that notice. A qualifying cancellation does not add a penalty and does not mark a no-show.

Authentication: Bearer access token.
Tag: Appointment.

Parameters:

- `path` `id` (string, required)

Request (application/json):

```json
{
  "reason": "I need a different day"
}
```
- `reason` (string, optional)

Responses:

- 201:
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### GET /appointment/{id}/eligibility

Returns the server clock and whether this appointment can be checked in, cancelled, or rescheduled. The client, the assigned technician, or an administrator may call it. `canCheckIn` is true only for a confirmed visit from `checkInOpensAt` through `checkInClosesAt`, including both of those instants. `technicianTimeZone` is the technician profile zone, or `UTC` when the profile has none.

Authentication: Bearer access token.
Tag: Appointment.

Parameters:

- `path` `id` (string, required)

Responses:

- 200: Eligibility for that appointment
- 401: Missing or invalid access token
- 403: The caller is not the client, the assigned technician, or an administrator

### POST /appointment/{id}/checkin

Client checks in for appointment (within 30min grace window)

Authentication: Bearer access token.
Tag: Appointment.

Parameters:

- `path` `id` (string, required)

Responses:

- 201:
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### PATCH /appointment/{id}/complete

Complete a confirmed or checked-in appointment

Authentication: Bearer access token.
Tag: Appointment.

Parameters:

- `path` `id` (string, required)

Responses:

- 200:
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### PATCH /appointment/{id}/confirm

Confirm an appointment (Tech or Admin only)

Authentication: Bearer access token.
Tag: Appointment.

Parameters:

- `path` `id` (string, required) — Appointment ID to confirm

Responses:

- 200: Appointment successfully confirmed
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### PATCH /appointment/{id}/deny

Deny an appointment (Tech or Admin only)

Authentication: Bearer access token.
Tag: Appointment.

Parameters:

- `path` `id` (string, required) — Appointment ID to deny

Request (application/json):

```json
{
  "reason": "Overlapping appointment with another client"
}
```

```json
{
  "reason": "Tech is unavailable at this time "
}
```
- `reason` (string, required) — Reason for nail tech can deny appointmnet

Responses:

- 200: Appointment successfully denied
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /appointment/{id}/reschedule

Client move. The previous row becomes RESCHEDULED and a new pending appointment keeps the original price and duration. A technician or administrator cannot move a confirmed appointment here; the client must accept a reschedule request. A pending request on this appointment becomes `SUPERSEDED`.

Authentication: Bearer access token.
Tag: Appointment.

Parameters:

- `path` `id` (string, required)

Request (application/json):

```json
{
  "startAt": "2026-12-22T15:00:00.000Z"
}
```
- `startAt` (string, required)

Responses:

- 409: The new time is already booked
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /appointment-reschedule/preview

Preview confirmed appointments a delay or one proposed time would affect. Nothing is saved. Preset delays are 10, 15, 30, 45, and 60 minutes. A custom delay is any whole number from 1 to 720. Send `delayMinutes` or `proposedStartAt`, not both. A specific time can be previewed for exactly one appointment.

Authentication: Bearer access token. Role: `NAIL_TECH`.
Tag: Appointment reschedule.

Request (application/json):

```json
{
  "delayMinutes": 30,
  "appointmentIds": ["appointment-id"]
}
```

```json
{
  "appointmentIds": ["appointment-id"],
  "proposedStartAt": "2027-06-21T15:00:00.000Z"
}
```

Responses:

- 201: One row per appointment with the original window, the proposed window, `eligible`, `available`, and `unavailableReason`
- 400: The delay and a specific time were both sent, or the time is outside working hours
- 401: Missing or invalid access token
- 403: The signed-in user is not the assigned technician
- 429: Too many reschedule requests from this client

### POST /appointment-reschedule

Send one pending request per selected confirmed appointment. The original appointment stays `CONFIRMED` until the client accepts. Send either a shared delay or separate proposed times, plus a reason. Each appointment can have one pending request. Sending the same window again returns 409. A different window supersedes the previous pending request. Two proposals in one call that overlap, including the cleaning buffer, are rejected and nothing is saved. A proposal may overlap its own original appointment. Checked-in, cancelled, completed, denied, already rescheduled, pending, and already-ended appointments are rejected. Checking in, completing, cancelling, or the client choosing another time closes a pending request as `SUPERSEDED` and releases the proposed time.

Authentication: Bearer access token. Role: `NAIL_TECH`.
Tag: Appointment reschedule.

Request (application/json):

```json
{
  "delayMinutes": 30,
  "appointmentIds": ["first-appointment-id", "second-appointment-id"],
  "reason": "Running late",
  "personalizedMessage": "I can start 30 minutes later."
}
```

```json
{
  "proposals": [
    {
      "appointmentId": "appointment-id",
      "proposedStartAt": "2027-06-21T15:00:00.000Z",
      "reason": "The earlier client ran long"
    }
  ]
}
```

Responses:

- 201: Separate pending requests. Each keeps `originalStartAt`, `originalEndAt`, `proposedStartAt`, `proposedEndAt`, `delayMinutes`, `expiresAt`, and status `PENDING`. `expiresAt` is the earlier of the request horizon and `proposedStartAt`
- 400: The appointment cannot be moved, or the proposed time is outside working hours or on a closure
- 403: The signed-in user is not the assigned technician
- 409: The proposed time conflicts with another booking or another pending request
- 429: Too many reschedule requests from this client

The client receives an in-app notification of type `APPOINTMENT_RESCHEDULE_REQUESTED`. Email, SMS, and push are recorded for a later delivery phase and are not sent.

### GET /appointment-reschedule

List requests. A client sees their own. A technician sees requests they sent. An administrator sees every request. Optional query `status` is `PENDING`, `ACCEPTED`, `DECLINED`, `EXPIRED`, `WITHDRAWN`, or `SUPERSEDED`. Expired requests are closed by this read and by the auto-cancel worker. Expiry does not change the appointment.

Authentication: Bearer access token.
Tag: Appointment reschedule.

Responses:

- 200: Requests with the snapshotted service, price, duration, and design
- 401: Missing or invalid access token

### POST /appointment-reschedule/{id}/accept

Accept the proposed time. The proposed start must be strictly after the current time. A confirmed visit with a later delay remains acceptable after its original end until that proposed start. Check-in, cancellation, completion, and any other resolution are rejected. That check, plus working hours, closures, other appointments, and cleaning buffers, runs inside the same transaction. The original row becomes `RESCHEDULED`. The new row is `CONFIRMED` and keeps the service name, price, duration, currency, buffer, and reference photos. A second accept returns 409. If `proposedStartAt` is already now or in the past, the request becomes `EXPIRED`, both people are notified, and the original appointment stays. If the proposed time was taken, the request becomes `SUPERSEDED`, both people are notified with `APPOINTMENT_RESCHEDULE_UNAVAILABLE`, the original appointment stays, and the technician can send another request.

Authentication: Bearer access token. Role: `CLIENT`, and only the appointment's client.
Tag: Appointment reschedule.

Responses:

- 201: The accepted request, including `replacementAppointmentId` for the new confirmed appointment
- 403: Another client tried to answer
- 409: Already answered, expired, no longer eligible, or the proposed time is gone
- 429: Too many reschedule requests from this client

### POST /appointment-reschedule/{id}/decline

Decline the proposal. The original appointment stays at its original time.

Authentication: Bearer access token. Role: `CLIENT`, and only the appointment's client.
Tag: Appointment reschedule.

Responses:

- 201: Status `DECLINED`
- 403: Another client tried to answer
- 409: The request is no longer pending

The technician receives `APPOINTMENT_RESCHEDULE_DECLINED`.

### POST /appointment-reschedule/{id}/withdraw

Withdraw a pending request. The original appointment is unchanged. The client receives `APPOINTMENT_RESCHEDULE_WITHDRAWN`.

Authentication: Bearer access token. Role: `NAIL_TECH`, and only the technician who sent it.
Tag: Appointment reschedule.

Responses:

- 201: Status `WITHDRAWN`
- 403: Another technician tried to withdraw it
- 409: The request is no longer pending

### POST /auth/admin-only


Authentication: Bearer access token.
Tag: auth.

Responses:

- 200: Admin-only action
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /auth/admins


Authentication: Public.
Tag: auth.

Request (application/json):

```json
{
  "username": "studio_admin",
  "password": "StrongP@ssw0rd",
  "email": "admin@example.com",
  "phoneNumber": "+12025550123"
}
```
- `username` (string, required)
- `password` (string, required)
- `email` (string, required)
- `phoneNumber` (string, required)
- `avatarUrl` (string, optional)

Responses:

- 201: Admin created with the server provision key. Not public registration.

### POST /auth/forgot-password


Authentication: Public.
Tag: auth.

Request (application/json):

```json
{
  "email": "abc@gmail.com"
}
```
- `email` (string, required)

Responses:

- 204:

### POST /auth/logout


Authentication: Public.
Tag: auth.

Request (application/json):

```json
{
  "refreshToken": "string"
}
```
- `refreshToken` (string, required)

Responses:

- 204:

### POST /auth/logout-all


Authentication: Bearer access token.
Tag: auth.

Responses:

- 204:
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### GET /auth/me


Authentication: Bearer access token.
Tag: auth.

Responses:

- 200: Current user
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### PATCH /auth/me


Authentication: Bearer access token.
Tag: auth.

Request (application/json):

```json
{
  "phoneNumber": "+12025550123",
  "avatarUrl": "https://example.com/avatar.jpg"
}
```
- `phoneNumber` (string, optional)
- `avatarUrl` (string, optional)

Responses:

- 200:
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /auth/refresh


Authentication: Public.
Tag: auth.

Request (application/json):

```json
{
  "refreshToken": "string"
}
```
- `refreshToken` (string, required)

Responses:

- 200:

### POST /auth/register


Authentication: Public.
Tag: auth.

Request (application/json):

```json
{
  "username": "duy_nguyen",
  "password": "StrongP@ssw0rd",
  "email": "abc@gmail.com",
  "phoneNumber": "+12025550123",
  "role": "CLIENT",
  "avatarUrl": "https://example.com/avatar.jpg"
}
```
- `username` (string, required)
- `password` (string, required)
- `email` (string, required)
- `phoneNumber` (string, required)
- `role` (CLIENT | NAIL_TECH, required)
- `avatarUrl` (string, optional)

Responses:

- 201: Account created. Verify email before sign-in.

### POST /auth/resend-verification


Authentication: Public.
Tag: auth.

Request (application/json):

```json
{
  "email": "abc@gmail.com"
}
```
- `email` (string, required)

Responses:

- 204:

### POST /auth/reset-password


Authentication: Public.
Tag: auth.

Request (application/json):

```json
{
  "token": "string",
  "password": "NewP@ssw0rd1"
}
```
- `token` (string, required)
- `password` (string, required)

Responses:

- 204:

### POST /auth/signin


Authentication: Public.
Tag: auth.

Request (application/json):

```json
{
  "username": "duy_nguyen",
  "password": "StrongP@ssw0rd"
}
```
- `username` (string, required) — Username or email address
- `password` (string, required)

Responses:

- 200: Signed in with username or email
- 401: Wrong username or password
- 403: Unverified or inactive account

### POST /auth/signup


Authentication: Public.
Tag: auth.

Request (application/json):

```json
{
  "username": "duy_nguyen",
  "password": "StrongP@ssw0rd",
  "email": "abc@gmail.com",
  "phoneNumber": "+12025550123",
  "role": "CLIENT",
  "avatarUrl": "https://example.com/avatar.jpg"
}
```
- `username` (string, required)
- `password` (string, required)
- `email` (string, required)
- `phoneNumber` (string, required)
- `role` (CLIENT | NAIL_TECH, required)
- `avatarUrl` (string, optional)

Responses:

- 201: Same as POST /auth/register. Public roles are CLIENT and NAIL_TECH only.

### PATCH /auth/users/{id}/account-status


Authentication: Bearer access token.
Tag: auth.

Parameters:

- `path` `id` (string, required)

Request (application/json):

```json
{
  "status": "ACTIVE"
}
```
- `status` (ACTIVE | SUSPENDED | DISABLED, required)

Responses:

- 200:
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### PATCH /auth/users/{id}/role


Authentication: Bearer access token.
Tag: auth.

Parameters:

- `path` `id` (string, required)

Request (application/json):

```json
{
  "role": "CLIENT"
}
```
- `role` (CLIENT | NAIL_TECH | ADMIN, required)

Responses:

- 200:
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### PATCH /auth/users/{id}/technician-status


Authentication: Bearer access token.
Tag: auth.

Parameters:

- `path` `id` (string, required)

Request (application/json):

```json
{
  "status": "PENDING"
}
```
- `status` (PENDING | APPROVED | REJECTED | SUSPENDED, required)

Responses:

- 200:
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /auth/verify-email


Authentication: Public.
Tag: auth.

Request (application/json):

```json
{
  "token": "string"
}
```
- `token` (string, required) — Opaque token from the email

Responses:

- 200: Email verified

### POST /availability


Authentication: Bearer access token.
Tag: Availability.

Request (application/json):

```json
{
  "techId": "1b2c3d4e-5678-90ab-cdef-1234567890ab",
  "startAt": "2025-10-05T09:00:00.000Z",
  "endAt": "2025-10-05T17:00:00.000Z",
  "status": "AVAILABLE"
}
```
- `techId` (string, required) — The Nail Tech's profile ID (UUID).
- `startAt` (string, required) — Start time of the availability slot (ISO 8601 date string).
- `endAt` (string, required) — End time of the availability slot (ISO 8601 date string).
- `status` (AVAILABLE | BUSY | LUNCH | ON_HOLD, required) — Status of the availability slot.

Responses:

- 200: Availability successfully created
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### GET /availability


Authentication: Bearer access token.
Tag: Availability.

Responses:

- 200: List of all availabilities
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### PATCH /availability/{id}/status


Authentication: Bearer access token.
Tag: Availability.

Parameters:

- `path` `id` (string, required)

Request (application/json):

```json
{
  "status": "AVAILABLE"
}
```
- `status` (AVAILABLE | BUSY | LUNCH | ON_HOLD, optional)

Responses:

- 200: Status successfully updated
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /design-reports


Authentication: Bearer access token.
Tag: design-reports.

Request (application/json):

```json
{
  "designId": "550e8400-e29b-41d4-a716-446655440000",
  "reason": "This photo is not a nail design."
}
```
- `designId` (string, required)
- `reason` (string, required)

Responses:

- 200: Portfolio design reported for review
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /images/appointments/{appointmentId}


Authentication: Bearer access token.
Tag: images.

Parameters:

- `path` `appointmentId` (string, required)

Request (multipart/form-data):

```json
{
  "file": "<file>"
}
```
- `file` (string, required)

Responses:

- 200: Private appointment reference image stored
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /images/avatar


Authentication: Bearer access token.
Tag: images.

Request (multipart/form-data):

```json
{
  "file": "<file>"
}
```
- `file` (string, required)

Responses:

- 200: Profile image uploaded or replaced
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /images/cover


Authentication: Bearer access token.
Tag: images.

Request (multipart/form-data):

```json
{
  "file": "<file>"
}
```
- `file` (string, required)

Responses:

- 200: Business cover image uploaded or replaced
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /images/inspiration


Authentication: Bearer access token.
Tag: images.

Request (multipart/form-data):

```json
{
  "file": "<file>"
}
```
- `file` (string, required)

Responses:

- 200: Private client inspiration image stored
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /images/maintenance/cleanup


Authentication: Bearer access token.
Tag: images.

Responses:

- 200: Deletes unreferenced uploads in the managed prefixes after the grace period
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /images/portfolio/{designId}


Authentication: Bearer access token.
Tag: images.

Parameters:

- `path` `designId` (string, required)

Request (multipart/form-data):

```json
{
  "file": "<file>"
}
```
- `file` (string, required)

Responses:

- 200: Photo added to a portfolio design
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /images/{id}


Authentication: Bearer access token.
Tag: images.

Parameters:

- `path` `id` (string, required)

Request (multipart/form-data):

```json
{
  "file": "<file>"
}
```
- `file` (string, required)

Responses:

- 200: Owned image replaced
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### GET /images/{id}


Authentication: Public.
Tag: images.

Parameters:

- `path` `id` (string, required)

Responses:

- 200: Image metadata. Private images require access.

### DELETE /images/{id}


Authentication: Bearer access token.
Tag: images.

Parameters:

- `path` `id` (string, required)

Responses:

- 200: Owned image deleted
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### GET /images/{id}/content


Authentication: Public.
Tag: images.

Parameters:

- `path` `id` (string, required)

Responses:

- 200: Image bytes. Private images require access.

### GET /images/{id}/thumbnail


Authentication: Public.
Tag: images.

Parameters:

- `path` `id` (string, required)

Responses:

- 200: Thumbnail bytes. Private images require access.

### GET /nail-tech-profile


Authentication: Public.
Tag: nail-tech-profile.

Parameters:

- `query` `sortYearOfExp` (string, optional)
- `query` `yearOfExp` (number, optional)
- `query` `limit` (string, optional)
- `query` `page` (string, optional)

Responses:

- 200: Approved technicians. Pending technicians are omitted.

### POST /nail-tech-profile/create


Authentication: Bearer access token.
Tag: nail-tech-profile.

Request (application/json):

```json
{
  "userId": "550e8400-e29b-41d4-a716-446655440000",
  "bio": "I am a manicurist can do acrylic",
  "yearOfExp": 5,
  "ratingAvg": 4.5,
  "bufferMinutes": 15,
  "workingHours": {
    "monday": [
      "09:00-12:00",
      "13:00-17:00"
    ],
    "tuesday": [
      "10:00-18:00"
    ]
  },
  "businessName": "Mina Nails",
  "specialties": [
    "gel"
  ],
  "timeZone": "America/New_York"
}
```
- `userId` (string, required) — User Id of a nail tech FK
- `bio` (string, optional) — bio of a nail tech
- `yearOfExp` (number, required) — Year of Experience
- `ratingAvg` (number, required) — Rating of nail tech
- `bufferMinutes` (number, required) — Buffer time between appointments (minutes)
- `workingHours` (object, required) — Weekly hours. Weekday keys accept "09:00-17:00" ranges. A canonical document may include week, holidays, vacations, and timeZone. A legacy { start, end } applies to every day.
- `businessName` (string, optional)
- `description` (string, optional)
- `profilePictureUrl` (string, optional)
- `coverImageUrl` (string, optional)
- `specialties` (array, optional)
- `location` (string, optional)
- `timeZone` (string, optional)
- `socialLinks` (object, optional)

Responses:

- 200: Technician profile created. Picture and cover fields are URLs. Portfolio images stay on /portfolio and catalog services stay on /services.
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### GET /nail-tech-profile/{id}


Authentication: Public.
Tag: nail-tech-profile.

Parameters:

- `path` `id` (string, required)

Responses:

- 200: Public technician profile and portfolio

### POST /notification

Create a new notification. Administrators only.

Authentication: Bearer access token.
Tag: notifications.

Request (application/json):

```json
{
  "userId": "user-123",
  "type": "PORTFOLIO_UPLOAD",
  "title": "New appointment booked",
  "body": "Client John booked an appointment"
}
```
- `userId` (string, required) — User ID receiving the notification
- `type` (PORTFOLIO_UPLOAD | APPOINTMENT_CREATED | APPOINTMENT_CONFIRMED | APPOINTMENT_DENIED | GENERAL | APPOINTMENT_CHECKED_IN | APPOINTMENT_CANCELLED | APPOINTMENT_NO_SHOW | APPOINTMENT_RESCHEDULED | APPOINTMENT_RESCHEDULE_REQUESTED | APPOINTMENT_RESCHEDULE_ACCEPTED | APPOINTMENT_RESCHEDULE_DECLINED | APPOINTMENT_RESCHEDULE_WITHDRAWN | APPOINTMENT_RESCHEDULE_EXPIRED | APPOINTMENT_RESCHEDULE_UNAVAILABLE, required) — Type of the notification
- `title` (string, required) — Notification title
- `body` (string, optional)

Responses:

- 201: Notification created successfully

### GET /notification

List the signed-in user's notifications, newest first. The body is `{ items, unreadCount, nextCursor }`.

Authentication: Bearer access token.
Tag: notifications.

Responses:

- 200: A page of the caller's notifications

### GET /notification/unread-count

Returns `{ unreadCount }` for the signed-in user.

Authentication: Bearer access token.
Tag: notifications.

Responses:

- 200: Unread count
- 401: Missing or invalid access token

### POST /notification/read-all

Marks every notification for the signed-in user as read and emits `notification.read` to that user's sockets.

Authentication: Bearer access token.
Tag: notifications.

Responses:

- 201: `{ updated }`
- 401: Missing or invalid access token

### GET /notification/admin

Lists notifications across accounts. Administrators only.

Authentication: Bearer access token.
Tag: notifications.

Responses:

- 200: A page of notifications
- 401: Missing or invalid access token
- 403: The caller is not an administrator

### GET /admin/notification-outbox

Lists supported outbox rows that exhausted five delivery attempts. The rows stay stored until an administrator replays them.

Authentication: Bearer access token.
Tag: notifications.

Responses:

- 200: Dead-lettered outbox rows
- 401: Missing or invalid access token
- 403: The caller is not an administrator

### POST /admin/notification-outbox/{id}/replay

Resets one exhausted outbox row and tries delivery again.

Authentication: Bearer access token.
Tag: notifications.

Parameters:

- `path` `id` (string, required)

Responses:

- 201: `{ id, delivered }`
- 401: Missing or invalid access token
- 403: The caller is not an administrator
- 404: That outbox row cannot be replayed

### DELETE /notification/{id}

Delete one notification. The caller must own it, or be an administrator.

Authentication: Bearer access token.
Tag: notifications.

Parameters:

- `path` `id` (string, required)

Responses:

- 200:
- 401: Missing or invalid access token
- 403: The caller does not own that notification

### PATCH /notification/{id}/read

Mark one notification as read. The caller must own it, or be an administrator.

Authentication: Bearer access token.
Tag: notifications.

Parameters:

- `path` `id` (string, required) — Notification ID

Responses:

- 200: Notification marked as read

### GET /notification/{userId}

List one account's notifications. The caller must be that user or an administrator. The body matches `GET /notification`.

Authentication: Bearer access token.
Tag: notifications.

Parameters:

- `path` `userId` (string, required) — User ID to filter notifications

Responses:

- 200: List of user-specific notifications

### PATCH /portfolio/designs/{designId}/service

Link a design to this technician’s service, or clear the price

Authentication: Bearer access token.
Tag: portfolio.

Parameters:

- `path` `designId` (string, required)

Request (application/json):

```json
{
  "technicianServiceId": "8f14e45e-ceea-467a-9a36-dedd4bf1d7f1"
}
```
- `technicianServiceId` (object, required) — Technician service to show on this design. Null leaves the design unpriced.

Responses:

- 200:
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /portfolio/{id}/portfolio

Upload a portfolio design photo for the signed-in technician

Authentication: Bearer access token.
Tag: portfolio.

Parameters:

- `path` `id` (string, required)

Request (multipart/form-data):

```json
{
  "file": "<file>"
}
```
- `file` (string, required)

Responses:

- 201:
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### GET /portfolio/{id}/portfolio

Public portfolio for a nail tech, including each design’s price and photos

Authentication: Public.
Tag: portfolio.

Parameters:

- `path` `id` (string, required)

Responses:

- 200: Designs newest first. service is null when the design has no active technician price. photos lists the stored images for that design.

### GET /profiles/me/client


Authentication: Bearer access token.
Tag: profiles.

Responses:

- 200: Current client profile
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### PATCH /profiles/me/client


Authentication: Bearer access token.
Tag: profiles.

Request (application/json):

```json
{
  "fullName": "Mina Nguyen",
  "email": "mina@example.com",
  "phoneNumber": "+12025550123",
  "avatarUrl": "https://example.com/avatar.jpg"
}
```
- `fullName` (string, optional)
- `email` (string, optional)
- `phoneNumber` (string, optional)
- `avatarUrl` (object, optional)
- `nailPreferences` (object, optional) — `shapes`, `lengths`, `colors`, `notes`, `location`, `budget`, `occasion`, `style`, `finish`. Omitted keys are kept.

Responses:

- 200: Updated client profile
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /profiles/me/client/favorites


Authentication: Bearer access token.
Tag: profiles.

Request (application/json):

```json
{
  "designId": "string"
}
```
- `designId` (string, required)

Responses:

- 200: Design added to favorites
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### DELETE /profiles/me/client/favorites/{designId}


Authentication: Bearer access token.
Tag: profiles.

Parameters:

- `path` `designId` (string, required)

Responses:

- 200: Design removed from favorites
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### GET /profiles/me/technician


Authentication: Bearer access token.
Tag: profiles.

Responses:

- 200: Current technician profile, including portfolio designs. Catalog services stay on GET /services.
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### PATCH /profiles/me/technician


Authentication: Bearer access token.
Tag: profiles.

Request (application/json):

```json
{
  "businessName": "Mina Nails",
  "description": "Gel, acrylic, and nail art.",
  "bio": "Ten years behind the table.",
  "profilePictureUrl": "https://example.com/profile.jpg",
  "coverImageUrl": "https://example.com/cover.jpg",
  "yearOfExp": 8,
  "specialties": [
    "gel",
    "nail art"
  ],
  "location": "Arlington, VA",
  "timeZone": "America/New_York",
  "bufferMinutes": 15,
  "workingHours": {
    "timeZone": "America/New_York",
    "week": {
      "monday": [
        {
          "start": "09:00",
          "end": "12:00"
        },
        {
          "start": "13:00",
          "end": "17:00"
        }
      ],
      "sunday": []
    },
    "holidays": [
      {
        "date": "2026-12-25",
        "name": "Christmas"
      }
    ],
    "vacations": [
      {
        "startDate": "2026-12-28",
        "endDate": "2026-12-30"
      }
    ]
  }
}
```
- `businessName` (object, optional)
- `description` (object, optional)
- `bio` (object, optional)
- `profilePictureUrl` (object, optional)
- `coverImageUrl` (object, optional)
- `yearOfExp` (number, optional)
- `specialties` (array, optional)
- `location` (object, optional)
- `timeZone` (object, optional)
- `socialLinks` (object, optional)
- `bufferMinutes` (number, optional)
- `workingHours` (object, optional) — Weekly hours. Weekday keys accept "09:00-17:00" ranges. A canonical document may include week, holidays, vacations, and timeZone. A legacy { start, end } applies to every day. An empty day is a day off. Two ranges on one day leave a lunch gap.

Responses:

- 200: Updated technician profile. Picture and cover are URLs. File upload is not part of this API.
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### GET /services


Authentication: Public.
Tag: services.

Parameters:

- `query` `page` (number, optional) — Page number for pagination
- `query` `limit` (number, optional) — Number of items per page
- `query` `sortPrice` (string, optional) — Sort by price (asc or desc)
- `query` `price` (number, optional) — Filter by maximum price

Responses:

- 200: List of services retrieved successfully.

### POST /services/create


Authentication: Bearer access token.
Tag: services.

Request (application/json):

```json
{
  "name": "Manicure",
  "description": "Manicure is cutting and shaping nails",
  "durationMinutes": 30,
  "price": 55.5,
  "isActive": true
}
```
- `name` (string, required) — Service name
- `description` (string, optional) — Service description
- `durationMinutes` (number, required) — Duration of the service in minutes
- `price` (number, required) — Price of the service in USD
- `isActive` (boolean, required) — Whether the service is active

Responses:

- 200: Service created successfully.
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### POST /services/technician


Authentication: Bearer access token.
Tag: services.

Request (application/json):

```json
{
  "techId": "d47c3ff5-c0f9-48ee-83ec-8830d7f7282f",
  "serviceId": "1413fa94-b292-4b02-8ab0-4f03942f72a9",
  "price": 85,
  "durationMinutes": 75
}
```
- `techId` (string, optional) — Technician user id. Admins must send it. A nail tech may omit it and prices their own services.
- `serviceId` (string, required) — Catalog service this technician is pricing
- `price` (number, required) — This technician’s price in US dollars
- `durationMinutes` (number, required) — This technician’s duration in minutes

Responses:

- 200: Technician price and duration saved for a catalog service.
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### GET /services/technician


Authentication: Public.
Tag: services.

Parameters:

- `query` `techId` (string, required)

Responses:

- 200: Prices and durations this technician has set.

### DELETE /services/{id}


Authentication: Bearer access token.
Tag: services.

Parameters:

- `path` `id` (string, required)

Responses:

- 200: Service removed successfully.
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### PATCH /services/{id}


Authentication: Bearer access token.
Tag: services.

Parameters:

- `path` `id` (string, required)

Request (application/json):

```json
{
  "name": "Manicure",
  "description": "Manicure is cutting and shaping nails",
  "durationMinutes": 30,
  "price": 55.5,
  "isActive": true
}
```
- `name` (string, optional) — Service name
- `description` (string, optional) — Service description
- `durationMinutes` (number, optional) — Duration of the service in minutes
- `price` (number, optional) — Price of the service in USD
- `isActive` (boolean, optional) — Whether the service is active

Responses:

- 200: Service updated successfully.
- 401: Missing or invalid access token
- 403: The signed-in role cannot perform this action

### GET /slots


Authentication: Public.
Tag: Slots.

Parameters:

- `query` `techId` (string, required)
- `query` `serviceId` (string, required)
- `query` `date` (string, required) — Technician-local calendar date, YYYY-MM-DD. A full timestamp is converted into that time zone.
- `query` `portfolioImageId` (string, optional) — Optional design. It must be linked to this technician and service.

Responses:

- 200: Open slots for the technician user id. techId may be a user id or a profile id; the response techId is always the user id. A slot that ends exactly at closing is included. price, durationMinutes, and currency come from that technician.

## Schema catalog

### AccountStatusDto

```json
{
  "status": "ACTIVE"
}
```
- `status` (ACTIVE | SUSPENDED | DISABLED, required)

### AdminNoteDto

```json
{
  "note": "Portfolio did not match the application"
}
```
- `note` (string, optional)

### AssignCategoryDto

```json
{
  "categoryId": "550e8400-e29b-41d4-a716-446655440000"
}
```
- `categoryId` (object, required)

### CancelAppointmentDto

```json
{
  "reason": "I need a different day"
}
```
- `reason` (string, optional)

### CreateAppointmentDto

```json
{
  "clientId": "string",
  "techId": "string",
  "serviceId": "string",
  "startAt": "2025-10-12T10:00:00.000Z",
  "reason": "Full manicure with nail art and cuticle treatment"
}
```
- `clientId` (string, required)
- `techId` (string, required)
- `serviceId` (string, required)
- `startAt` (string, required) — Start time of the appointment (must fit within availability)
- `reason` (string, optional) — Optional note or reason for booking (e.g., "Full manicure with nail art")
- `portfolioImageId` (string, optional) — Portfolio design to book. It must belong to the technician and be linked to the selected service.

### CreateAvailabilityDto

```json
{
  "techId": "1b2c3d4e-5678-90ab-cdef-1234567890ab",
  "startAt": "2025-10-05T09:00:00.000Z",
  "endAt": "2025-10-05T17:00:00.000Z",
  "status": "AVAILABLE"
}
```
- `techId` (string, required) — The Nail Tech's profile ID (UUID).
- `startAt` (string, required) — Start time of the availability slot (ISO 8601 date string).
- `endAt` (string, required) — End time of the availability slot (ISO 8601 date string).
- `status` (AVAILABLE | BUSY | LUNCH | ON_HOLD, required) — Status of the availability slot.

### CreateCategoryDto

```json
{
  "name": "Gel",
  "description": "Gel manicure and extensions"
}
```
- `name` (string, required)
- `description` (string, optional)

### CreateDesignReportDto

```json
{
  "designId": "550e8400-e29b-41d4-a716-446655440000",
  "reason": "This photo is not a nail design."
}
```
- `designId` (string, required)
- `reason` (string, required)

### CreateNailTechProfileDto

```json
{
  "userId": "550e8400-e29b-41d4-a716-446655440000",
  "bio": "I am a manicurist can do acrylic",
  "yearOfExp": 5,
  "ratingAvg": 4.5,
  "bufferMinutes": 15,
  "workingHours": {
    "monday": [
      "09:00-12:00",
      "13:00-17:00"
    ],
    "tuesday": [
      "10:00-18:00"
    ]
  },
  "businessName": "Mina Nails",
  "specialties": [
    "gel"
  ],
  "timeZone": "America/New_York"
}
```
- `userId` (string, required) — User Id of a nail tech FK
- `bio` (string, optional) — bio of a nail tech
- `yearOfExp` (number, required) — Year of Experience
- `ratingAvg` (number, required) — Rating of nail tech
- `bufferMinutes` (number, required) — Buffer time between appointments (minutes)
- `workingHours` (object, required) — Weekly hours. Weekday keys accept "09:00-17:00" ranges. A canonical document may include week, holidays, vacations, and timeZone. A legacy { start, end } applies to every day.
- `businessName` (string, optional)
- `description` (string, optional)
- `profilePictureUrl` (string, optional)
- `coverImageUrl` (string, optional)
- `specialties` (array, optional)
- `location` (string, optional)
- `timeZone` (string, optional)
- `socialLinks` (object, optional)

### CreateNotificationDto

```json
{
  "userId": "user-123",
  "type": "PORTFOLIO_UPLOAD",
  "title": "New appointment booked",
  "body": "Client John booked an appointment"
}
```
- `userId` (string, required) — User ID receiving the notification
- `type` (PORTFOLIO_UPLOAD | APPOINTMENT_CREATED | APPOINTMENT_CONFIRMED | APPOINTMENT_DENIED | GENERAL | APPOINTMENT_CHECKED_IN | APPOINTMENT_CANCELLED | APPOINTMENT_NO_SHOW | APPOINTMENT_RESCHEDULED | APPOINTMENT_RESCHEDULE_REQUESTED | APPOINTMENT_RESCHEDULE_ACCEPTED | APPOINTMENT_RESCHEDULE_DECLINED | APPOINTMENT_RESCHEDULE_WITHDRAWN | APPOINTMENT_RESCHEDULE_EXPIRED | APPOINTMENT_RESCHEDULE_UNAVAILABLE, required) — Type of the notification
- `title` (string, required) — Notification title
- `body` (string, optional)

### CreateServiceDto

```json
{
  "name": "Manicure",
  "description": "Manicure is cutting and shaping nails",
  "durationMinutes": 30,
  "price": 55.5,
  "isActive": true
}
```
- `name` (string, required) — Service name
- `description` (string, optional) — Service description
- `durationMinutes` (number, required) — Duration of the service in minutes
- `price` (number, required) — Price of the service in USD
- `isActive` (boolean, required) — Whether the service is active

### CreateTechnicianServiceDto

```json
{
  "techId": "d47c3ff5-c0f9-48ee-83ec-8830d7f7282f",
  "serviceId": "1413fa94-b292-4b02-8ab0-4f03942f72a9",
  "price": 85,
  "durationMinutes": 75
}
```
- `techId` (string, optional) — Technician user id. Admins must send it. A nail tech may omit it and prices their own services.
- `serviceId` (string, required) — Catalog service this technician is pricing
- `price` (number, required) — This technician’s price in US dollars
- `durationMinutes` (number, required) — This technician’s duration in minutes

### DenyAppointmentDto

```json
{
  "reason": "Tech is unavailable at this time "
}
```
- `reason` (string, required) — Reason for nail tech can deny appointmnet

### EmailDto

```json
{
  "email": "abc@gmail.com"
}
```
- `email` (string, required)

### FavoriteDesignDto

```json
{
  "designId": "string"
}
```
- `designId` (string, required)

### LinkPortfolioServiceDto

```json
{
  "technicianServiceId": "8f14e45e-ceea-467a-9a36-dedd4bf1d7f1"
}
```
- `technicianServiceId` (object, required) — Technician service to show on this design. Null leaves the design unpriced.

### NailPreferencesDto

```json
{
  "shapes": [
    "almond",
    "square"
  ],
  "lengths": [
    "short",
    "medium"
  ],
  "colors": [
    "black",
    "nude"
  ],
  "notes": "Gel only, no acrylic"
}
```
- `shapes` (array, optional)
- `lengths` (array, optional)
- `colors` (array, optional)
- `notes` (string, optional)

### ProvisionAdminDto

```json
{
  "username": "studio_admin",
  "password": "StrongP@ssw0rd",
  "email": "admin@example.com",
  "phoneNumber": "+12025550123"
}
```
- `username` (string, required)
- `password` (string, required)
- `email` (string, required)
- `phoneNumber` (string, required)
- `avatarUrl` (string, optional)

### RefreshTokenDto

```json
{
  "refreshToken": "string"
}
```
- `refreshToken` (string, required)

### RegisterDto

```json
{
  "username": "duy_nguyen",
  "password": "StrongP@ssw0rd",
  "email": "abc@gmail.com",
  "phoneNumber": "+12025550123",
  "role": "CLIENT",
  "avatarUrl": "https://example.com/avatar.jpg"
}
```
- `username` (string, required)
- `password` (string, required)
- `email` (string, required)
- `phoneNumber` (string, required)
- `role` (CLIENT | NAIL_TECH, required)
- `avatarUrl` (string, optional)

### RescheduleAppointmentDto

```json
{
  "startAt": "2026-12-22T15:00:00.000Z"
}
```
- `startAt` (string, required)

### ResetPasswordDto

```json
{
  "token": "string",
  "password": "NewP@ssw0rd1"
}
```
- `token` (string, required)
- `password` (string, required)

### RoleChangeDto

```json
{
  "role": "CLIENT"
}
```
- `role` (CLIENT | NAIL_TECH | ADMIN, required)

### SignInDTO

```json
{
  "username": "duy_nguyen",
  "password": "StrongP@ssw0rd"
}
```
- `username` (string, required) — Username or email address
- `password` (string, required)

### SocialLinksDto

```json
{
  "instagram": "https://instagram.com/mina.nails",
  "website": "https://minanails.example"
}
```
- `instagram` (object, optional)
- `facebook` (object, optional)
- `tiktok` (object, optional)
- `website` (object, optional)

### TechnicianStatusDto

```json
{
  "status": "PENDING"
}
```
- `status` (PENDING | APPROVED | REJECTED | SUSPENDED, required)

### TokenDto

```json
{
  "token": "string"
}
```
- `token` (string, required) — Opaque token from the email

### UpdateCategoryDto

```json
{
  "name": "Gel nails"
}
```
- `name` (string, optional)
- `description` (string, optional)
- `isActive` (boolean, optional)

### UpdateClientProfileDto

```json
{
  "fullName": "Mina Nguyen",
  "email": "mina@example.com",
  "phoneNumber": "+12025550123",
  "avatarUrl": "https://example.com/avatar.jpg"
}
```
- `fullName` (string, optional)
- `email` (string, optional)
- `phoneNumber` (string, optional)
- `avatarUrl` (object, optional)
- `nailPreferences` (object, optional) — merged with the saved preference object. Keys: `shapes`, `lengths`, `colors`, `notes`, `location`, `budget`, `occasion`, `style`, `finish`.

### UpdateMeDto

```json
{
  "phoneNumber": "+12025550123",
  "avatarUrl": "https://example.com/avatar.jpg"
}
```
- `phoneNumber` (string, optional)
- `avatarUrl` (string, optional)

### UpdateServiceDto

```json
{
  "name": "Manicure",
  "description": "Manicure is cutting and shaping nails",
  "durationMinutes": 30,
  "price": 55.5,
  "isActive": true
}
```
- `name` (string, optional) — Service name
- `description` (string, optional) — Service description
- `durationMinutes` (number, optional) — Duration of the service in minutes
- `price` (number, optional) — Price of the service in USD
- `isActive` (boolean, optional) — Whether the service is active

### UpdateTechnicianProfileDto

```json
{
  "businessName": "Mina Nails",
  "description": "Gel, acrylic, and nail art.",
  "bio": "Ten years behind the table.",
  "profilePictureUrl": "https://example.com/profile.jpg",
  "coverImageUrl": "https://example.com/cover.jpg",
  "yearOfExp": 8,
  "specialties": [
    "gel",
    "nail art"
  ],
  "location": "Arlington, VA",
  "timeZone": "America/New_York",
  "bufferMinutes": 15,
  "workingHours": {
    "timeZone": "America/New_York",
    "week": {
      "monday": [
        {
          "start": "09:00",
          "end": "12:00"
        },
        {
          "start": "13:00",
          "end": "17:00"
        }
      ],
      "sunday": []
    },
    "holidays": [
      {
        "date": "2026-12-25",
        "name": "Christmas"
      }
    ],
    "vacations": [
      {
        "startDate": "2026-12-28",
        "endDate": "2026-12-30"
      }
    ]
  }
}
```
- `businessName` (object, optional)
- `description` (object, optional)
- `bio` (object, optional)
- `profilePictureUrl` (object, optional)
- `coverImageUrl` (object, optional)
- `yearOfExp` (number, optional)
- `specialties` (array, optional)
- `location` (object, optional)
- `timeZone` (object, optional)
- `socialLinks` (object, optional)
- `bufferMinutes` (number, optional)
- `workingHours` (object, optional) — Weekly hours. Weekday keys accept "09:00-17:00" ranges. A canonical document may include week, holidays, vacations, and timeZone. A legacy { start, end } applies to every day. An empty day is a day off. Two ranges on one day leave a lunch gap.
