# Konnector rebuild guide

This is a **web-only** rebuild guide for Konnector. Its browser workspace portal, browser admin portal and REST/webhook endpoints are in scope; native iOS/Android clients and mobile binaries are out of scope. Keep the existing workspace integrations and customer data readable. Konnector is a multi-tenant business integration and messaging platform, not a single-workspace WhatsApp client.

This feature inventory was checked against the current app router, dashboard view components, client data/services, Functions/API handlers, and Firestore rules/schema artifacts. Older README or Markdown descriptions were not used as the product specification.

## Product scope

Konnector lets a business connect messaging providers and use a unified REST API, workspace dashboard, inbox, templates, contacts, API keys, webhooks, automations, usage/billing and audit tools. WhatsApp Cloud API is the implemented provider. The provider catalog also shows future channels; do not present a roadmap item as a working integration.

### User roles and main workflows

- **Workspace Owner:** create/manage workspace, members, integrations, billing, private credentials, API keys, deletion and data retention.
- **Administrator:** workspace-wide operational and configuration access where granted by Konnector role.
- **Developer:** integrations, keys, API setup and technical configuration; role rules distinguish this from billing/owner-only actions.
- **Agent:** handle conversations and send authorized messages.
- **Viewer:** read-only workspace visibility.
- **Platform administrator:** separate platform-level authority for review workspaces, internal Meta test assets, global pricing and platform settings. Never infer this role from membership or Central identity.

Customer path: sign in → create/select workspace → connect WhatsApp by standard Embedded Signup, Business App Coexistence, or manual credentials → validate integration → sync contacts/templates → send/receive messages → monitor delivery, usage and billing. Existing public Embedded Signup review gates must stay disabled until Meta permits customer onboarding. Internal authorized testing uses a separate controlled test path.

## Firestore data model

The product project is `bakayise-konnector`, with the default Firestore database. Workspace records are rooted at `workspaces/{workspaceId}`. `firebase-blueprint.json` is the entity/path schema reference and deployed `firestore.rules` plus `firestore.indexes.json` are part of the data contract. Preserve both Hosting sites (`bakayise-konnector` and `bakayise-konnector-admin`) and their function rewrites.

## Firebase project and Hosting identifiers

| Firebase project/repo label | Firebase project ID | Hosting site IDs |
| --- | --- | --- |
| Konnector | `bakayise-konnector` | `bakayise-konnector`, `bakayise-konnector-admin` |
| Bakayise Central | `bakayise-company` | `bakayise-company` (expected default; verify in Console) |

The repository records project IDs and Hosting site IDs, not the Firebase Console display-name field. Verify that display name and the Central Hosting site in Console before rebuild/deployment.

| Path | Contract |
| --- | --- |
| `users/{uid}` | Public profile data such as UID, display name, theme preference, default workspace ID and timestamps. This path is modeled as `UserPublic`; it is not a `users_public` collection. |
| `users/{uid}/private/{docId}` | Owner-only email/phone and privacy/retention information modeled as `UserPrivate`. Keep PII out of the parent profile. |
| `workspaces/{workspaceId}` | Name, slug, owner UID, country/currency, environment mode, active/pending/suspended status, review-workspace flag, retention setting, billing account/status and timestamps. |
| `workspaces/{workspaceId}/members/{uid}` | Membership, display info, role (`Owner`, `Administrator`, `Developer`, `Agent`, `Viewer`) and timestamps. Owner ID and member record should agree for privileged actions. |
| `.../integrations/{integrationId}` | Non-secret provider metadata: provider, label, onboarding/connection method, status/health, WABA/phone IDs, display number, Meta app/API version, validation, coexistence/sync status and actor/timestamps. Customer tokens are not in this browser-visible document. |
| `.../private_credentials/{credentialId}` | Backend-only encrypted provider credentials. A stable master key and AES-GCM encryption are required. Never send decrypted tokens to browser or log them. |
| `.../contacts/{contactId}` | Workspace-scoped name/phone/channel, opt-in state, consent evidence/source/purpose/operator and withdrawal metadata, tags and timestamps. Consent history is append-only/server-controlled. |
| `.../conversations/{conversationId}` | Integration/contact links, contact snapshot, channel/status, assignment, unread count, preview, last inbound time and 24-hour service-window expiry. |
| `.../conversations/{conversationId}/messages/{messageId}` | Message direction, type, origin, delivery status/provider ID, body/template/media metadata, sender and created time. `origin` distinguishes API, WhatsApp Business App echo and history; echoes/history are not API-billable by default. |
| `.../conversations/{conversationId}/notes/{noteId}` | Internal workspace note, author and timestamp. |
| `.../templates/{templateId}` | Local template body/components/category/language plus independent provider approval/rejection state and reconciliation metadata. |
| `.../api_keys/{keyId}` | Safe metadata only: name, environment, prefix, scopes, status/expiry/last use/creator. The raw API key is shown only once and server stores a hash. |
| `.../webhooks/{webhookId}` and `webhook_deliveries/{deliveryId}` | Outgoing webhook destination/event filters, active state, signed delivery state/attempts and retry status. Destinations require SSRF validation. |
| `.../usage_records/{recordId}`, `audit_logs/{logId}`, `automations/{id}`, `ai_agents/{id}` | Usage counters/analytics, audit events and workspace automation definitions. Optional AI-agent configuration records exist and are disabled by default; the current customer route tree does not expose the AI-agent configuration view. Backend-created usage/audit records are authoritative. |
| `billing_accounts/{accountId}` and its `invoices`, `payment_methods`, `workspaces` children | Platform billing ownership, payment method references, invoice state and workspace associations. Provider charges and Konnector fees remain separate. |
| `provider_pricing/{id}` | Platform-maintained rate/currency/effective date data; customers cannot self-assign a paid rate plan. |
| `platform_config/{configId}`, `system_errors/{errorId}`, `platform_audit_logs/{id}` | Global feature/settings state, platform errors and privileged administrator audit records. Server-controlled paths. |
| `meta_phone_bindings/{sha256(phoneNumberId)}`, `meta_waba_bindings/{sha256(wabaId)}` | Global uniqueness/ownership bindings so one Meta phone/WABA cannot be actively attached to conflicting workspace integrations. Preserve binding and disconnect/tombstone semantics. |
| `meta_webhook_unassigned/{eventId}`, `meta_deleted_waba_tombstones/{id}`, `meta_hosted_onboarding_pending/{id}`, `meta_hosted_onboarding_claims/{id}` | Unmatched/deduplicated webhook and hosted-onboarding recovery records. Never infer a workspace from an unassigned webhook. |
| `meta_js_signup_sessions/{sha256(state)}` and its private credential child | Short-lived state-bound Embedded Signup session/status and backend-only authorization material. Store status/sanitized diagnostics separately from private credentials. |
| `meta_embedded_signup_access/{grantId}` | Explicit platform-admin grant for an eligible existing user/workspace to test internal Embedded Signup. A grant is not a workspace role or Meta permission. |

All tenant documents include or resolve a workspace ID. Every API, webhook, Firestore listener, private credential operation, and destructive operation must enforce workspace scope. Existing account and integration IDs are durable references; do not duplicate ownership across workspaces.

Preserve document IDs, path casing, timestamp types, provider IDs, status enums, and references across workspaces, members, integrations, contacts, conversations, messages, templates, usage, billing and audit records. Keep credentials out of public integration documents. When backing up Firestore, enumerate subcollections recursively; a parent export does not include message/note children or private credential children. Storage media objects and Secret Manager versions are separate from Firestore and require their own preservation inventory.

## WhatsApp connection modes

1. **Standard Cloud API Embedded Signup:** create or select eligible Meta assets using the configured Meta app/configuration, request an authorization code in the browser, exchange it server-side, validate WABA/phone membership, subscribe the WABA to Konnector webhooks, encrypt/store the token, then activate only after the full required setup succeeds.
2. **WhatsApp Business App Coexistence:** launch Embedded Signup with `featureType: "whatsapp_business_app_onboarding"`. Handle supported Coexistence status, app echoes, app-state and optional history sync events. Do not run Cloud API phone registration blindly for a mobile-app number. Keep customer consent, supported event payloads, origin checks and Meta’s flow restrictions explicit.
3. **Manual API connection:** workspace supplies authorized Meta app/business credentials through a protected backend flow. Preserve server-side token validation, encrypted storage and workspace isolation.

## Complete web feature inventory

- **Public/auth/onboarding:** public Konnector landing/product explainer, login and signup, Central callback and legacy credential-migration callback/notice, workspace onboarding wizard, error/recovery/terms surfaces, account menu, theme preference and route/deep-link handling.
- **Workspace operation:** overview, create/select workspace, workspace details and member roles, role-aware account/settings access, integrations, integration diagnostics, internal Meta Review workspace access, test connection status and safe disconnect/recovery. Private platform admin routes/settings remain separate from customer workspace roles.
- **Messaging:** unified inbox with conversation list, unread badge, message search/filter/detail, assignment/status, contact details, notes, send/reply, approved template send, media references, delivery/read/failure updates, contact create/edit/import/export and consent/opt-in/withdrawal history. Keep the 24-hour service window, template categories, sender identity and provider message ID visible in relevant detail surfaces.
- **Templates and developer tools:** template CRUD/preview, Meta sync and approval/rejection status; API key create-once/revoke/rotate, hash/scopes/expiry and usage; outgoing webhook setup, event selection, signature and delivery attempts/retry; workspace WhatsApp reply automation rules and run status; developer docs/OpenAPI/examples; usage analytics, billing/invoices/payment methods, activity/audit logs and account settings. Optional AI-agent configuration exists in source but has no current customer route; keep it disabled and out of customer navigation unless a route and product gate are deliberately added.
- **Meta App Review and operations:** standard Embedded Signup, Coexistence, manual Cloud API connection, hosted flow where separately enabled, app eligibility/approval messages, test-workspace diagnostics, Meta asset bindings, WABA webhook fields and connection recovery. Do not report success until backend verification completes. Preserve review/test fixtures listed above and distinguish simulated evidence from real provider events.
- **Shared small features:** responsive navigation/breadcrumbs, theme and account switching, unread counts, copy-key/snippet controls, form validation, empty/loading/error states, privacy/legal notices, SSRF-safe webhook URLs, retention cleanup, usage/billing idempotency and admin audit trail.

### Current navigation and route map verified in the app

- The root URL is the landing page when signed out and the Overview dashboard when signed in. Sign-in, sign-up, standalone developer docs, and the legacy migration notice are view states in the root app, not separate `/login` or `/signup` paths.
- Dashboard paths are `/overview`, `/workspaces`, `/workspaces/:workspaceId/details` (also accepts `/members`), `/integrations`, `/messages`, `/contacts`, `/templates`, `/api-keys`, `/webhooks`, `/automations`, `/docs`, `/billing`, `/account`, and `/super-admin`. `/team` redirects to the Workspaces view.
- `/auth/bakayise/callback` and `/auth/bakayise/migration-callback` handle shared-account completion. The `admin.konnector.bakayise.com` and `bakayise-konnector-admin.web.app` hosts render the platform-admin console separately from customer workspace navigation.
- The workspace dashboard exposes Overview, Workspaces, Integrations, Messages, Reply Automations, Contacts, Message Templates, API Keys, Webhooks, Developer Documentation, Billing and Account; Super Admin is available only to platform admins.

Public onboarding gates include `META_JS_ES_ENABLED`, `FEATURE_EMBEDDED_SIGNUP`, Meta review/Tech Provider approvals, and applicable per-flow checks. Current docs note that public onboarding is disabled. Do not simulate a successful production authorization or trust a browser event as proof of authorization.

### Preserve the existing Meta App Review test setup

- Meta app ID: `1477296877844693`. The previously supplied Embedded Signup configuration ID is `3153347924997522`; before reuse, confirm in Meta Developers that it is the currently valid v4 JavaScript/Login for Business configuration. Existing review documentation distinguishes the current v4 popup configuration from a possibly separate hosted/legacy configuration, so do not silently substitute one for the other. Keep the configured runtime setting `META_EMBEDDED_SIGNUP_V4_CONFIG_ID` aligned with the verified dashboard value. Session Info version is `3` and the launch flow is v4.
- Canonical review workspace ID: `review_2626f47581a3df379109e64a`. Preserve `workspaces/{id}` as active, `environmentMode: test`, `isReviewWorkspace: true`, and the owner/member relationships. Review membership is managed through server routes and audited; supported non-owner roles are Administrator, Developer, Agent, and Viewer.
- Internal test config: `meta_internal_test_configs/current`, with the workspace/integration binding, WABA ID, phone number ID, connection status, test sender and approved-recipient allowlist. Do not copy live IDs, phone numbers or credentials into this guide or into browser code.
- Internal platform test integration: `workspaces/{reviewWorkspaceId}/integrations/internal_meta_test`; encrypted/private credential document: `workspaces/{reviewWorkspaceId}/private_credentials/internal_meta_test`. Templates, conversations, messages, and webhook events remain workspace-scoped. The platform token used by this internal fixture is held in the existing `KONNECTOR_SECRETS` Secret Manager bundle, not Firestore or the browser.
- Preserve `platform_config/global.metaEmbeddedSignupMode`, `meta_embedded_signup_access`, sanitized `meta_js_signup_sessions`, phone/WABA binding collections and their expiry/disconnect state. These records prevent duplicate asset ownership and let an authorized reviewer test the v4 flow without opening public customer onboarding.
- Internal Embedded Signup requires server gates `META_JS_ES_ENABLED=true`, `META_INTERNAL_ES_ENABLED=true`, and `FEATURE_EMBEDDED_SIGNUP=true`, mode `internal_testing`, valid app/config/secret/encryption configuration, active test workspace, appropriate existing workspace role and explicit access grant. Public production mode must remain blocked until Meta approvals are complete. Hosted signup has separate controls; do not conflate the hosted callback with the JavaScript SDK popup.
- Preserve the existing runtime configuration contract. Non-secret settings include `META_APP_ID`, `META_GRAPH_API_VERSION`, `META_EMBEDDED_SIGNUP_V4_CONFIG_ID`, `META_JS_ES_ENABLED`, `META_INTERNAL_ES_ENABLED`, `FEATURE_EMBEDDED_SIGNUP`, and the separately gated `META_HOSTED_ES_ONBOARDING_ENABLED`. Secret values are in Firebase Secret Manager's `KONNECTOR_SECRETS` bundle; the code expects the named keys `META_WEBHOOK_VERIFY_TOKEN`, `META_APP_SECRET`, `META_SYSTEM_USER_TOKEN`, and `KONNECTOR_MASTER_KEY`. Preserve secret names/versions and access bindings, never copy their values to Markdown, `.env`, Git or browser settings. Config IDs/app IDs are configuration identifiers, not token substitutes.
- Existing Meta review guidance lives in `docs/meta-app-review-readiness.md`, `docs/meta-embedded-signup-app-review.md`, `docs/phase-2-implementation.md`, and `docs/security-review.md`. Carry their honest-evidence rules forward: distinguish simulated messages from real Meta webhooks, never display tokens/codes, and do not claim an unverified live provider action.

## Message, webhook and billing behavior

- Inbound Meta webhooks are HMAC-verified against the raw request body, normalized, deduplicated by provider event/message IDs and resolved to one integration/workspace. Ambiguous/unmatched records remain unassigned rather than being guessed into a tenant.
- Outbound messages go through a workspace/API-key scoped server endpoint. Check key hash/scope/status/expiry, workspace ownership, integration, consent evidence, templates and WhatsApp service window before provider send. Persist outbound status and later delivery/read/failure updates idempotently.
- Public customer API keys store SHA-256 hash and safe metadata only; API key scopes and rate limits are enforced by the backend.
- Keep app-originated, mobile-app echoes, and historical sync messages distinct. Do not create duplicate message rows or webhook loops. Don’t count mobile app echoes/history as billable API sends. Keep Meta charges separate from platform billing.
- Meta events, customer-facing outbound webhooks and delivery retries need bounded retry/backoff, signing and dedupe.

## Minimal backend boundary

Functions/server remain necessary for Meta OAuth/code exchange, token encryption, provider sends, Meta webhooks, API-key validation, payment/usage accounting, webhook signing and SSRF checks, privileged workspace/integration operations, scheduled cleanup/retention and retry tasks. Keep ordinary scoped workspace metadata reads on Firebase client SDK when rules allow. Do not move secrets to Vite variables.

## Bakayise Central sign-in

- Central project: `bakayise-company`; product ID: `bakayise-konnector`.
- Konnector and its admin portal use `/auth/bakayise/callback`; preserve the registered portal origins and Central callable allowlist documented in `docs/BAKAYISE-FIREBASE-BROKER.md` / Central `REBUILD_GUIDE.md`.
- Central owns shared credentials/identity; Konnector project `bakayise-konnector` owns product Auth sessions, workspaces, role membership, integrations and billing. Broker custom tokens preserve mapped Konnector UID; central account links do not grant Konnector workspace roles.
- Preserve state check, short-lived one-use exchange, fixed origin/product/project allowlist, cross-project token signer configuration and product-local role checks. Do not break the Central contract used by the other products.

## Shared visual style, stack and build shape

Konnector and Ndarama are the reference pair for the Bakayise web design system. Preserve their shared look and responsive behavior in Konnector itself and in Examifying, Uncedo and Central. Keep each product's logo and product-specific routes; keep shared chrome consistent.

- **Palette:** lime `#a3e635` is the shared action/selection/focus accent. Use page backgrounds `#fafaf9` (light) and `#09090b` (dark); main surfaces `#ffffff` and `#18181b`; raised surfaces `#f8fafc` and `#27272a`; primary text `#0f172a` and `#f1f5f9`; muted text in slate neutrals. Active navigation uses lime with dark text. Keep the same semantic success, warning, error, disabled and focus states across products and verify contrast in both themes.
- **Typography and components:** Plus Jakarta Sans for headings, DM Sans for body and controls, and JetBrains Mono for code or dense numeric values. Match shared button/input heights, borders, radii, cards, table density, spacing, hover states and focus rings. Tables remain plain, semantic and horizontally scrollable on mobile.
- **Application shell:** desktop `lg` (1024px) and above uses a 64px top bar, fixed full-height left sidebar and independently scrolling main viewport. Sidebar is 256px expanded or 72px collapsed; header and centered page content resize with it and leave no stale gutter. Center content in the available viewport with `max-w-7xl` (1280px) and consistent 24px/32px content gutters. Below `lg`, hide the persistent sidebar, keep the top bar and use a 288px left slide-in drawer capped at 85vw with an overlay. Keep shell controls stable while the page scrolls.
- **Navigation behavior:** use the same compact icon-and-label rows, lime active state, collapse control, drawer structure, breadcrumb/page title, account/workspace context placement and theme control. Navigation labels and role filtering remain Konnector-specific. Do not add helper paragraphs under items or duplicate nav menus. Keep Konnector's workspace selector and account menu in the top bar.
- **Logo:** preserve the existing Konnector SVG and 1024px logo files exactly. Use the Konnector mark in the shared brand slot; do not recolor, redraw or replace it with another product's logo.
- **Theme:** provide `system`, `light` and `dark` modes, default to system, and keep the selected preference when changed.
- Current web stack: React 19, TypeScript, Vite, Tailwind CSS v4, Firebase client/Admin, Express API, Firebase Functions v2, Zod, Lucide, Motion, `@google/genai`, Playwright and Vitest. Functions host API/webhook routes; Cloud Tasks handle async work/retries. Read the existing package manifests/lockfiles for exact package versions and runtime requirements.
- Keep OpenAPI/developer docs aligned with actual API endpoints. The local Express server is not automatically the deployed Functions implementation; port features explicitly when rebuilding.

## Rebuild acceptance checklist

- Central sign-in succeeds from both portals and returns the same mapped UID.
- Owner/member role tests prove workspace isolation across every collection and API.
- API key is never persisted or returned in raw form after initial creation.
- Meta code, token, signature, consent, webhook retry, dedupe, billing classification, and all three connection modes have isolated tests.
- Public signup stays disabled until approvals; Coexistence does not use standard-only phone registration.
- No real Meta/Paystack credentials or customer payloads are in Git, docs, logs, or browser responses.

## Feature parity gate before retiring the current client

Create a route-by-route matrix from the current app and backend. For every visible control, record its page/view, current handler or API, workspace scope, role/feature gate, Firestore or external side effect, expected success result, and loading/empty/error behavior. Map the replacement route and handler, then mark the row verified only after exercising it with synthetic data and checking that it preserves existing tenant records. Cover all member roles and platform-admin paths, including login/onboarding, inbox send and delete, templates, keys, webhooks, automations, billing, Meta review tooling and failure recovery. Keep optional AI-agent configuration marked as unavailable to customers until a route and gate actually expose it. Do not retire the current portal or backend until every in-scope row is verified; add enhancements after parity is established.

## Required live-data preservation before removing the old client

1. Confirm project `bakayise-konnector`, default Firestore database, both Hosting site IDs, function region/runtime, Storage bucket, Secret Manager secret names/versions, Cloud Tasks queue/region, and current Meta app/config settings. Do not export secret values into Git.
2. Make a restorable Firestore backup outside Git and a recursive inventory of top-level collections, every workspace collection/subcollection, document IDs, field types/status enums, indexes and cross-record references. Separately inventory workspace media object paths, audit/usage history, review fixtures, Meta bindings, webhook dedupe records and billing/invoice records.
3. Confirm the canonical review workspace, internal config doc and integration/credential paths still bind to the same WABA/phone asset. Keep the token only in Secret Manager and retain Meta’s external business assets. Do not delete or reset these Firestore documents during code cleanup.
4. New code must first read the existing project/database in read-only mode. Exercise review diagnostics and the test workspace before any write. Verify a new authorized review user still needs both membership and a specific access grant; never open customer onboarding to make the test pass.
5. For each write migration, reconcile workspace counts, integration bindings, message IDs, webhook event IDs, template provider IDs, invoice/payment IDs and Storage object references; support retry without duplicates and maintain a restore path.

## Local rebuild configuration archive

This workspace has a root `.env` and `REBUILD_ENV_VALUES.pdf`, both Git-ignored. They preserve labels and values found in existing repo-local environment files; some fields were blank in their source. Treat the PDF as an unencrypted private file. Firebase Secret Manager values not present in local files, including the live `KONNECTOR_SECRETS` bundle contents, are not included.

Before implementing provider behavior, compare every callback/event/permission with current official Meta docs. Existing Konnector phase/security docs record the specific provider contracts that remained unverified in the inspected source checkout.
