# Konnector WhatsApp Embedded Signup: Meta setup and review guide

## Current release gates

Konnector supports the Facebook JavaScript SDK Embedded Signup v4 code path. External customer onboarding remains disabled. Internal testing requires all of the following: server feature flags enabled, the platform mode set to `internal_testing`, a v4 Facebook Login for Business configuration ID, an active review workspace, and an explicit user/workspace allowlist grant. The allowlist does not grant Meta app roles or bypass Meta asset eligibility.

The existing hosted configuration is not used by this popup flow. The neutral hosted callback remains separate and is not an OAuth redirect for the JavaScript SDK authorization-code exchange.

## Meta dashboard configuration

1. Open [Meta for Developers](https://developers.facebook.com/apps/) and select app `1477296877844693`.
2. Open **Facebook Login for Business → Configurations → Create configuration**.
3. Select the **Embedded Signup** use case and the **WhatsApp Cloud API** product. Create and save the configuration, then copy its new configuration ID. Do not reuse the hosted configuration ID unless Meta's configuration details explicitly show it is the new supported v4 Login for Business configuration.
4. Open **WhatsApp → Embedded Signup → Embedded Signup Builder** and use **Check a launch config** for the new configuration. Confirm it launches the v4 Cloud API experience and does not request unsupported coexistence or migration.
5. In **Facebook Login for Business → Settings** (or the app's OAuth settings, depending on the dashboard view), enable Client OAuth Login, Web OAuth Login, Enforce HTTPS, and Login with the JavaScript SDK. Add `https://konnector.bakayise.com` as an allowed JavaScript SDK domain. Keep the existing approved redirect URI settings for other flows; this popup flow does not use the hosted callback as its redirect URI.
6. In **App settings → Basic**, verify the app domains include `konnector.bakayise.com` and the required parent domain `bakayise.com`.
7. In **Webhooks**, select the WhatsApp Business Account object, set the callback to `https://bakayise-konnector.web.app/api/webhooks/meta`, and subscribe to `messages`, `message_template_status_update`, and `account_update`. Preserve the existing webhook verify token in Secret Manager.
8. Confirm the app's allowed roles/test users and test WABA/phone number are eligible for Embedded Signup. Keep the internal test number separate from production assets.
9. Provide the new v4 configuration ID to the deployment operator for the non-secret `META_EMBEDDED_SIGNUP_V4_CONFIG_ID` runtime setting. Do not send access tokens, app secrets, or phone PINs through chat or browser tooling.

## Permissions requested

- `whatsapp_business_messaging`: required for Konnector's WhatsApp send/receive and message status functions.
- `whatsapp_business_management`: required to discover WABAs/phone numbers, subscribe the app, and synchronize/manage templates.
- `business_management`: not requested by this implementation. Add it only if a reviewed Meta API operation is later shown to require business portfolio discovery beyond the assets explicitly shared through Embedded Signup.

Do not request permissions that are not used by the submitted product functionality. Meta still decides eligibility, approval, and which assets a user may share.

## App Review recording script

Record a clean browser session with a Meta-authorized reviewer/test user and a dedicated test WABA/phone. Keep tokens, PINs, authorization codes, and browser network payloads out of the recording.

1. Sign in to Konnector and open an internal test workspace explicitly granted to this user.
2. Open Workspace Settings and show the internal-test eligibility notice.
3. Click **Connect with Meta**. Show the official Meta popup, the business/WABA and test number selection, and the Meta consent screen.
4. Finish the popup and show Konnector validating the authorized assets, webhook readiness, and template sync. If Meta requests number verification or registration, stop and show the user-facing Action Required state unless Meta has explicitly approved the dedicated test asset for that operation.
5. Show the connected number, synchronized templates, and the Konnector workspace label. Do not claim a connection succeeded unless the UI and server diagnostics show `Connected` with validated webhook and template statuses.
6. With a recipient explicitly listed in the internal test allowlist and consent recorded, send an approved test template. Show the matching message in the recipient's WhatsApp, then reply from that recipient and show the inbound message/status in the same workspace Inbox. This is a live test only when performed with an authorized test recipient and an approved test asset.
7. Show that workspace API/webhook events remain scoped to the workspace, and that an unauthorized recipient or workspace cannot use the connection.
8. Show that disconnect removes Konnector's stored authorization without deleting the Meta business or phone assets or workspace message history.

## Review evidence to prepare

- A reviewer test user and a dedicated authorized test workspace.
- A dedicated Meta test WABA and number; no production number migration or deregistration.
- A privacy-policy section describing the minimum account/business identifiers, phone metadata, template data, messages, status events, retention, deletion, and customer support process.
- A data-flow diagram showing the browser's one-time authorization code going to Konnector's server, encrypted server-side token storage, webhook signature verification, tenant-scoped Firestore paths, and workspace API/webhook delivery.
- A concise explanation of why each requested permission is needed and a real recording of the tasks above.

Do not submit the app for review, publish it, enable production onboarding, or claim Meta approval as part of this guide.
