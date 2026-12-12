# Phase 2 implementation and verification

## Implemented in the deployed Functions source

- Workspace-scoped Meta template operations were added to the deployed `api` Function: synchronize from the connected WABA, submit a draft, request a template edit, and delete a provider template. Provider status and rejection reason are retained separately from Konnector's local draft state. These calls use the customer's encrypted WABA token; the browser never receives it. Meta's request/response shape is mocked in unit tests, but no live Graph API call was made.
- `/v1/messages` now consumes Firestore transaction-backed per-workspace, per-key, and endpoint counters. Default free-plan caps are 120/minute and 3,000/hour per workspace, 30/minute and 600/hour per key, plus a 20/minute send endpoint burst ceiling. A platform administrator can assign `apiRateLimitPlan` as `starter`, `growth`, or `enterprise`; new workspaces default to free and cannot self-assign a paid plan. A scheduled bounded cleanup removes expired counter documents. A limit response uses HTTP 429 and `Retry-After`.
- Consent records now include status, server timestamp, source, purpose/scope, evidence reference, recording operator, and withdrawal timestamp/reason. Each change creates append-only history using the server endpoint. Client-created contacts must remain pending, and client Firestore writes cannot create consent history or claim Meta approval. Message sending requires the current opt-in record and evidence reference.
- Authenticated, workspace-isolated media upload and download routes were added to Functions. Uploads are capped at 10 MiB and restricted to selected WhatsApp media MIME types, are stored under `workspaces/{workspaceId}/media/`, and are uploaded to Meta for outbound use. Inbound Meta media is fetched on demand through the tenant's token, stored in the same tenant prefix, and downloaded through an authenticated route. Retention and workspace deletion remove objects in that prefix.
- The JavaScript SDK signup backend has separately gated session creation and completion routes. Sessions use a 256-bit random state, store only its hash, bind the Firebase user and workspace, expire after ten minutes, and are consumed transactionally. Completion exchanges the SDK code server-side, checks the returned WABA and phone membership, subscribes the WABA, encrypts the token, and creates the integration. Both `META_JS_ES_ENABLED` and `FEATURE_EMBEDDED_SIGNUP` must be true; customer onboarding remains disabled. Phone registration is not implemented.

## Meta documentation and live verification blockers

Requests to `developers.facebook.com` from this workspace fail with `Operation not permitted`, so the implementation has not been compared against current page contents or exercised against a real Meta test asset. URLs to retrieve and confirm externally:

- Hosted Embedded Signup and the known PARTNER_ADDED contract: <https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/hosted-es>
- JavaScript Embedded Signup: <https://developers.facebook.com/docs/whatsapp/embedded-signup/>
- Message templates: <https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates>
- Cloud API media: <https://developers.facebook.com/docs/whatsapp/cloud-api/reference/media>
- Data deletion callback: <https://developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback/>
- WhatsApp permissions: <https://developers.facebook.com/docs/permissions/reference/whatsapp_business_messaging/> and <https://developers.facebook.com/docs/permissions/reference/whatsapp_business_management/>
- Business Management permission: <https://developers.facebook.com/docs/permissions/reference/business_management/>

Confirm against current documentation before enabling the signup flag or relying on edits/deletions in production:

1. For JavaScript SDK signup: the exact `FB.login` options and `authResponse.code` contract; how WABA, phone number, and business IDs arrive (including event origin and message schema); whether the code exchange requires a `redirect_uri`; its exact value and matching requirements; code lifetime/replay behavior; token type/lifetime; and the required permissions.
2. Confirm that `POST /{WABA_ID}/subscribed_apps` is required for this provider flow and sufficient for webhook delivery, plus the required permission and response semantics.
3. Confirm whether the WABA template API supports edits on `POST /{template-id}` with `name` and `language` query parameters on the selected Graph version, and the currently supported deletion arguments, response fields, and statuses.
4. Confirm the full supported WhatsApp MIME types, maximum size per type, and expected media metadata/download host for the configured Graph API version.
5. Confirm the official data-deletion signed-request verification contract, the exact `confirmation_code` and `url` response schema, callback HTTP statuses, status URL polling behavior, retry rules, and whether the cited data-deletion URL has moved. The current callback remains disabled until this is verified.
6. Confirm whether `business_management` is genuinely required for any requested feature. Do not request it solely because it was used by an earlier token.

The hosted account-update webhook is distinct from the JavaScript SDK path. The existing handler accepts `account_update` `PARTNER_ADDED`, stores unmatched WABA notifications in an isolated pending queue, and does not infer workspace ownership. A claim still requires separate authorization and the hosted claim route remains disabled.

## Remaining data/deployment limitations

- Most recent release (2026-12-11): Functions, Firestore rules/indexes, and both Hosting sites were deployed to `bakayise-konnector`. All six Functions report `ACTIVE`; `api` and `metaWebhook` are bound to the existing `KONNECTOR_SECRETS` Secret Manager secret at version 4. The bundle was not modified. The duplicate plain environment variable for the webhook verification token was removed, and the deployed Functions report no such plain variable.
- The combined Firebase deploy command returned exit 1 only after each Function update succeeded because the Artifact Registry image cleanup policy is unset. No cleanup policy was applied, preserving rollback image history. A separate Hosting deployment completed successfully for `bakayise-konnector` and `bakayise-konnector-admin`.
- The project has not initialized Firebase Storage. The attempted Storage rules deployment returned Firebase's “Get Started” requirement before publishing Storage rules. No bucket was created. Media upload/download handlers are deployed but will fail until the project owner initializes Storage and deploys `storage.rules`; the console entry point is `https://console.firebase.google.com/project/bakayise-konnector/storage`. Initializing the bucket may incur usage charges.
- Retention continues in dry-run mode. The new media scanner follows each workspace's existing retention preference; no destructive retention pass was run.
- The Firestore Emulator Suite passed all 3 tenant/security assertions using isolated synthetic data and the `demo-konnector-phase2` project on port 8189. The configured port avoids the environment's reserved 8080 service port.
- The API-key limiter helper has a transaction-backed synthetic unit test; concurrency against real Firestore Emulator is pending. Each accepted `/v1/messages` request uses up to five counter document reads and writes, and cleanup runs daily.
- Provider API tests use mocked fetch responses. No real Meta send, template submission, media upload/download, webhook subscription, or OAuth exchange was run.
- Do not turn on either Embedded Signup flag until Meta approval, current callback/event contracts, credentials, and the completion flow have been verified with an authorized Meta test business.
- Live HTTPS checks returned HTTP 200 for both Hosting defaults, both custom domains, `/v1/health`, and the OAuth landing route. The unauthenticated webhook GET returned the expected HTTP 403. No valid Meta signature or live Meta message was submitted.
