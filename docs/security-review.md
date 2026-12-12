# Targeted security review (11 December 2026)

## Controls observed or implemented

- Firebase Auth remains the user identity provider; destructive Functions requests verify Firebase ID token signature, revocation, verified email, and `auth_time` within five minutes.
- Workspace deletion checks both `workspaces/{workspaceId}.ownerId` and that user’s Owner membership, plus exact-name confirmation. Account deletion refuses while the account owns a workspace.
- Existing Firestore rules retain their default-deny behavior; no rule was relaxed for backend operations. Functions use Admin SDK privileges and therefore perform explicit tenant/path checks.
- `/v1/messages` resolves an API key by SHA-256 hash, validates active state, scope, expiry, and that the integration and contact belong to the key’s workspace. It requires an evidence-backed opt-in record and a 24-hour customer-service window for free-form text/media. Templates require a Meta-approved synchronized record and exact placeholder count. Text, approved templates, and image/document/audio/video sends are implemented in the deployed Functions source.
- Meta webhooks validate the raw-body `X-Hub-Signature-256` HMAC with the server secret and constant-time comparison. Event IDs are deduplicated. Unknown or ambiguous WABA/phone mappings stay unassigned and are not tagged as dashboard test events; current ingestion cannot reliably identify Meta dashboard test traffic, so it is labeled `unmatched_unverified`.
- Customer Meta tokens are encrypted in tenant-scoped private credential documents. Platform secrets remain in the existing single Firebase Secret Manager JSON bundle. No secret value was changed for this work.
- Meta template list/sync, submit, edit request, and delete routes are implemented in the Functions API source and use the workspace's encrypted customer token. Provider status/rejection fields are kept separate from local drafts. Live Graph behavior remains unverified.
- API quotas use atomic Firestore transactions with workspace/key/endpoint windows and 429/Retry-After responses; expired counter documents are cleaned by a bounded scheduled function.
- Consent status/source/scope/evidence/operator and withdrawal data is kept on the contact and append-only consent history records. Only backend writes can create that history or grant current opt-in; existing contacts were not backfilled with fictional evidence.
- Media routes use an authenticated workspace boundary, fixed storage prefixes, selected MIME allowlists, a 10 MiB upper limit, private/no-store downloads, and the connected customer's Graph token for inbound/outbound media operations.
- JavaScript SDK onboarding session/completion routes exist separately from the hosted flow and remain disabled by server flags. Session state is random, hashed at rest, user/workspace bound, short-lived, and single-use.

## Gaps to close before App Review/production

- Firestore Emulator Suite tests need localhost socket access; this workspace denied binding, so rule emulator assertions remain pending. The deterministic quota unit test is not a substitute for emulator concurrency testing.
- Real Graph API tests for template operations, media upload/download, and status transitions are pending because Meta docs and live test assets are unavailable.
- Media sending and receiving are implemented but need authorized Meta test-asset verification. Existing integration records do not receive inferred consent history; owners must record consent evidence before new messages can be sent through `/v1/messages`.
- The older local Express API in `server/app.ts` is not the deployed Functions backend; API contracts only implemented there are not automatically present in production Functions.
- Data deletion cannot revoke customer authorization in Meta, delete outside-prefix/external media, or erase copies in customer webhooks/provider backups. Retention cleanup is dry-run by default; no destructive run was executed.
- The official Meta signed data-deletion callback contract (signed_request parsing, response status URL shape and confirmation code requirements) could not be retrieved because outbound documentation access failed. The legacy fake callback is disabled and must not be registered.
- Hosted OAuth redirect semantics remain unverified. `META_HOSTED_ES_ONBOARDING_ENABLED` remains false; no authorization code or callback query parameters are processed.
- JavaScript Embedded Signup has server-side infrastructure, but its client SDK event/message shape, redirect URI behavior, code-exchange contract, token duration, and account-subscription requirements must be checked against the current official Meta documentation before flags can be enabled. Meta app approval is also outstanding.
- The Firebase Admin SDK bypasses Firestore rules by design. New privileged operations are workspace-scoped, but production checks against live tenant data and IAM roles are pending.
