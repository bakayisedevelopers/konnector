# Data retention and deletion operations

## Current behavior

- Workspace setting `dataRetentionDays` is honored by the scheduled scanner, bounded to 7–3,650 days. The existing workspace default is 365 days; invalid or absent values also resolve to 365.
- `enforceDataRetention` runs daily at 02:17 UTC in `europe-west1`. `RETENTION_DRY_RUN` defaults to dry-run for every deployment. No expired records are deleted unless the runtime environment is deliberately configured with `RETENTION_DRY_RUN=false` and redeployed.
- The scanner paginates in bounded pages and saves a workspace cursor. It targets root and nested `messages`, nested `notes`, old conversations whose child records are all old, stale contacts with no remaining conversation, workspace webhook events, webhook deliveries, and unmatched webhook payloads. The unmatched-payload diagnostic window is 30 days because no workspace preference can safely be inferred before association.
- Expired records with absent/malformed timestamps are preserved. Storage object deletion only accepts URLs that resolve to the configured Firebase bucket; external URLs are never followed or deleted. Workspace erasure also removes objects under `workspaces/{workspaceId}/`.
- Retention logs aggregate counts only. They omit workspace IDs, message bodies, phone numbers, and webhook content. A dry-run is not a deletion audit or guarantee.
- Workspace erasure leaves a WABA-ID hash tombstone for 90 days so late Meta events cannot be written back into an unassigned global payload collection. A later verified `PARTNER_ADDED` event clears that tombstone; the retention scanner counts/removes expired tombstones (also dry-run by default).

## User requested erasure

- A workspace deletion request requires a valid, non-revoked Firebase ID token, verified email, `auth_time` within five minutes, exact workspace-name confirmation, the `Owner` membership, and matching `workspaces/{id}.ownerId`. The API marks the tenant `deletion_requested`; Firestore rules then deny client workspace access/writes, the deployed message API refuses sends, and webhook tasks avoid creating tenant records while deletion is pending.
- A deterministic request document makes retries idempotent. The `processDataDeletion` Cloud Task recursively removes workspace Firestore data, including private credentials, API keys, integration records, conversations, contacts, and webhook subscriptions, then deletes objects under the workspace prefix. Status can be checked by the requesting authenticated user with `GET /api/deletion/requests/{requestId}`.
- Account deletion requires recent authentication, explicit `DELETE MY ACCOUNT`, and no owned workspace. It removes memberships and `users/{uid}` descendants before deleting the Firebase Auth user.
- The minimal completed request record retains the request hash, a one-way hash of the requester UID for status authorization, request type, status, and timestamps, not the raw user ID, workspace ID, or message content.

## Limitations and operating assumptions

- Workspace deletion does not revoke the customer’s authorization in Meta Business Settings and cannot delete Meta’s own copies, external webhook copies, provider backups, or media URLs outside Konnector’s Firebase Storage prefix. Customers must remove the integration from Meta separately.
- The data model does not identify every historical storage-object naming scheme, nor does it have a complete inbound consent evidence record. Those need review before making a blanket deletion or compliance claim.
- Legal holds, invoices, abuse/security records, and statutory records may require retention. No detailed retention schedule for those records has been supplied; Konnector must define it with its operator/legal adviser.
- Before activating retention deletion: inspect several dry-run cycles and counts, verify bucket naming and indexes in the production project, back up as appropriate, then obtain explicit operator authorization. Set `RETENTION_DRY_RUN=false` only after that review.
