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
   cd functions && npm install && npm run build && cd ..
   firebase emulators:start
   ```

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
   firebase deploy --only firestore,functions,hosting
   ```
4. Configure Google Cloud Secret Manager & Cloud Tasks queue (`konnector-webhook-events` in `europe-west1`) for production webhook processing.

## Remaining Manual Configuration Steps

Before launching in production with real WhatsApp traffic:
1. **Firebase Auth Providers:** Ensure Email/Password and Google Sign-In are enabled in the Firebase Console Authentication settings.
2. **Meta App & Business Verification:** Complete Meta Business Verification, configure your Meta App (`META_APP_ID`, `META_APP_SECRET`), and set `META_WEBHOOK_VERIFY_TOKEN`.
3. **Meta App Review:** Submit screencasts from a dedicated Test Workspace requesting `whatsapp_business_messaging` and `whatsapp_business_management`. Enable `FEATURE_EMBEDDED_SIGNUP=true` only after Tech Provider approval.
4. **Master Key & Domain:** Set a strong 32-byte `KONNECTOR_MASTER_KEY` and your production `APP_URL` / `KONNECTOR_API_BASE_URL` in server secrets.
5. **Legal Review:** Have legal counsel review the draft POPIA Privacy Policy and Terms of Service pages before public launch.
