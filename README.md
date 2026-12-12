# Konnector — Unified Business Integration Platform

**Connect once. Build anything.**

Konnector is a multi-tenant, API-first business integration platform enabling applications to connect messaging services, social platforms, and AI systems through one unified REST API and webhook infrastructure.

## Architecture

- **Outbound REST Flow:** External Applications → Konnector REST API (`/v1/*`) → SHA-256 API Key Auth & Rate Limiting → Workspace Resolution → Standardized Integration Adapter → Direct External Platform API (Meta WhatsApp Cloud API).
- **Inbound Webhook Flow:** Meta Cloud API Webhook → Konnector Webhook Gateway (`/api/webhooks/meta`) → `X-Hub-Signature-256` HMAC Verification → Deduplication & Workspace Lookup → Inbox Persistence → Signed Outgoing Client Webhooks (SSRF-guarded with exponential backoff retries).

## Project Structure

- `/src/App.tsx` — Root router (Public Landing Page, Firebase Auth, Workspace Onboarding, Dashboard Shell).
- `/src/lib/firebase.ts` & `/src/lib/firestoreService.ts` — Client Firebase SDK initialization, connection test, structured error handling, and Firestore CRUD/listeners.
- `/src/components/LandingPage.tsx` — Public marketing & developer landing page.
- `/src/components/dashboard/*` — Overview, Workspaces, Integrations Marketplace, Unified Inbox, Contacts, Templates, API Keys, Webhooks, Automations, AI Agents, Usage & Analytics, Activity Logs, Developer Docs & API Playground, Team Members, Billing, Settings, and Super Admin Portal.
- `/server/app.ts`, `/server/security.ts`, `/server/vault.ts`, `/server/webhookDispatcher.ts`, `/server/adapters/whatsappAdapter.ts` — Express REST API gateway, AES-256-GCM secret encryption, SHA-256 API key auth, SSRF guardrails, Meta webhook verification, and direct WhatsApp Graph API calls.
- `/functions/src/index.ts` — 2nd-generation Firebase Cloud Functions (`onRequest` API & Meta webhook gateway, Secret Manager integration, Cloud Tasks retries).
- `/firestore.rules` & `/firestore.indexes.json` — Hardened multi-tenant RBAC Firestore rules and composite indexes.
- `/firebase-blueprint.json` — Entity schema and collection path intermediate representation.
- `/tests/konnector.test.ts` & `/firestore.rules.test.ts` — Automated Vitest suite.

## Local Development

1. Copy `.env.example` to `.env` and populate configuration values as needed.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Run the development server (Express API + Vite SPA on port `3000`):
   ```bash
   npm run dev
   ```
4. Run automated tests and rule security linting:
   ```bash
   npm test
   npm run lint
   npm run lint:rules
   ```
5. Optional: Run the **Firebase Emulator Suite** locally:
   ```bash
   npm run test:emulator
   ```
   The emulator test uses a `demo-` project and synthetic data. It never connects to the production Firestore database.

## Deployment Instructions

1. Build frontend assets:
   ```bash
   npm run build
   ```
2. Build 2nd-generation Cloud Functions:
   ```bash
   cd functions && npm install && npm run build && cd ..
   ```
3. Deploy Firestore Rules, Indexes, Cloud Functions, and Hosting:
   ```bash
   firebase deploy --project bakayise-konnector --only firestore,functions,hosting
   ```
4. Create the Cloud Tasks queue (`konnector-webhook-events` in `europe-west1`) for webhook processing. Set non-secret Functions configuration (including `META_APP_ID`, `META_GRAPH_API_VERSION`, and `META_HOSTED_ES_ONBOARDING_ENABLED=false`) in the project-specific Functions environment file. Sensitive values are read from Firebase Secret Manager.

## Meta Hosted Signup Infrastructure

The Meta-hosted redirect route is a neutral landing page at `/api/oauth/meta/callback`. It deliberately ignores authorization query parameters and is not an OAuth completion endpoint. Hosted signup completion is driven by the signed `account_update` `PARTNER_ADDED` webhook. New WABAs remain in a backend-only pending queue until a Konnector platform administrator verifies the customer's authorization and associates the account with a workspace. The association API stays disabled unless `META_HOSTED_ES_ONBOARDING_ENABLED=true`; do not enable it before Tech Provider, Business Verification, and App Review requirements are complete.

Prepare a single local JSON bundle, then upload that bundle as the sole Firebase Secret Manager secret. The script carries forward the existing webhook verification token from the ignored project Functions env file without displaying it:

```bash
npm run meta:secret-bundle
```

Edit the ignored `functions/secrets.private.json` locally to add `META_APP_SECRET`, `META_SYSTEM_USER_TOKEN`, and a stable random 32-byte `KONNECTOR_MASTER_KEY`; keep all values out of chat and source control. Then upload the JSON as one Secret Manager secret:

```bash
firebase functions:secrets:set KONNECTOR_SECRETS --data-file functions/secrets.private.json --project bakayise-konnector
```

Keep the existing `META_WEBHOOK_VERIFY_TOKEN` unchanged during migration. `META_APP_SECRET` and `META_SYSTEM_USER_TOKEN` must be supplied by the Meta app administrator. Rotating `KONNECTOR_MASTER_KEY` requires re-encrypting stored customer tokens first. `META_APP_ID`, `META_GRAPH_API_VERSION`, and `META_EMBEDDED_SIGNUP_CONFIG_ID` remain non-secret runtime configuration. Firebase's `defineSecret` binding injects the single bundle into the API and webhook functions. Customer business tokens are AES-256-GCM encrypted before storage in each workspace's backend-only `private_credentials` path.

The server retrieves the customer token only after an administrator claim, using the customer `owner_business_id`, Meta's `appsecret_proof`, and `fetch_only=true`; it then discovers every phone number under that WABA. It does not infer workspace ownership from the webhook and does not perform phone registration or WABA webhook subscriptions until their requirements are confirmed.

The source checkout targets Hosting site `bakayise-konnector`; deployment commands specify that Firebase project explicitly. If the saved Firebase CLI token expires, reauthenticate in the same Cloud workspace before deployment. Never paste access tokens into chat.

## Phase 2 Meta and API features

The deployed Functions source includes authenticated Meta template list/sync, submit, edit, and delete handlers; Firestore-backed workspace/API-key/endpoint quotas; contact consent history; and tenant-scoped WhatsApp media upload/download handlers. Template and media handlers use the encrypted customer-specific integration token. See [`docs/phase-2-implementation.md`](docs/phase-2-implementation.md) for endpoint coverage, test status, and official Meta documentation checks still required.

JavaScript SDK Embedded Signup uses separate short-lived session and completion routes under `/api/meta/embedded-signup/**`. Both the server feature flags and Meta App Review gate remain off. The Meta-hosted landing callback remains neutral and separate.

## Remaining Manual Configuration Steps

Before launching in production with real WhatsApp traffic:
1. **Firebase Auth Providers:** Ensure Email/Password and Google Sign-In are enabled in the Firebase Console Authentication settings.
2. **Meta App & Business Verification:** Complete Meta Business Verification, configure your Meta App (`META_APP_ID`), add the Meta app secret and provider system-user token to the single `KONNECTOR_SECRETS` JSON secret, and preserve the existing `META_WEBHOOK_VERIFY_TOKEN` value in that bundle.
3. **Meta App Review:** Submit screencasts from a dedicated Test Workspace requesting `whatsapp_business_messaging` and `whatsapp_business_management`. Enable `FEATURE_EMBEDDED_SIGNUP=true` only after Tech Provider approval.
4. **Master Key & Domain:** Set a strong 32-byte `KONNECTOR_MASTER_KEY` and your production `APP_URL` / `KONNECTOR_API_BASE_URL` in server secrets.
5. **Legal Review:** Have legal counsel review the draft POPIA Privacy Policy and Terms of Service pages before public launch.
