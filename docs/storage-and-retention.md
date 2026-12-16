# Image storage and retention

The API keeps public and private objects in separate buckets.

| Kind | Bucket | Who can read | Retention |
| --- | --- | --- | --- |
| Technician avatar, cover, and portfolio | `S3_BUCKET` (public) | Anyone with the object URL | Kept while the technician profile or portfolio row exists. Deleting the image removes the object. |
| Client inspiration | `S3_PRIVATE_BUCKET` | The owning client. Other accounts receive 403. | Kept until the client deletes it or the account is removed. |
| Appointment reference | `S3_PRIVATE_BUCKET` | The client and the technician on that appointment | Kept with the appointment. Deleting the appointment removes the reference. |

Uploads must be JPEG, PNG, or WebP. `IMAGE_MAX_BYTES` defaults to 5 MB. `IMAGE_MAX_DIMENSION` defaults to 1600 pixels. Larger files and other formats are rejected. Images are re-encoded before they are stored.

Private responses use `Cache-Control: private, no-store`. Public portfolio URLs are not access-controlled by the API after they are published.

Do not put private inspiration or appointment references in the public bucket. Production needs both `S3_BUCKET` and `S3_PRIVATE_BUCKET`, plus `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY`, and `S3_SECRET_KEY` from the secret store. Those values are not committed.
