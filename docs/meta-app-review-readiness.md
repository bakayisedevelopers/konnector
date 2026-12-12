# Konnector Meta Tech Provider App Review guide

This guide describes the current deployed Konnector workflow and a truthful reviewer demonstration. Customer onboarding remains disabled until Meta approval and security validation are complete. Never present a simulated message as a WhatsApp message delivered by Meta.

## Permissions

| Permission | Why Konnector uses it | Feature and reviewer route | Evidence and restrictions |
|---|---|---|---|
| `whatsapp_business_messaging` | To send permitted WhatsApp messages and receive message, status, read, and failure webhooks for a connected WABA. | Sign in at `https://konnector.bakayise.com`, open a review workspace, then **Unified Inbox**. Send an approved template to an authorized test recipient. Receive a reply on that recipient and show the real webhook-created message and status. | Requires an authorized Meta test WABA, phone number, an allowlisted test recipient, an approved template, current opt-in where applicable, and a system-user token with the required access. No live Meta send or receive has been verified until these events appear from Meta. |
| `whatsapp_business_management` | To discover WABA phone numbers and list, create, synchronize, edit, and delete WhatsApp message templates. | In the admin portal, use **Internal WhatsApp test diagnostics → Test Meta connection and webhook subscription** and **Sync Meta templates**. In the workspace open **Message Templates** to distinguish local drafts from Meta templates and submit/manage provider templates. | Meta approval and the connected test WABA’s granted access are required for live operations. A template's live approval state is shown only after Graph API sync. |
| `business_management` | Not required by the currently implemented internal test workflow. It may be required for the separate hosted Tech Provider token-discovery flow if Meta's current documentation confirms that scope. | No reviewer feature currently requests this permission. Do not include it in an App Review request unless the exact implemented business-management API operation and current Meta documentation justify it. | Hosted `PARTNER_ADDED` account association/token retrieval remains distinct and must not be treated as completed by this internal test flow. |

Official documentation references to verify before submitting:

- [WhatsApp Cloud API](https://developers.facebook.com/docs/whatsapp/cloud-api/)
- [WhatsApp Business Management API templates](https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates)
- [JavaScript Embedded Signup](https://developers.facebook.com/docs/whatsapp/embedded-signup/)
- [Meta-hosted Embedded Signup](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/hosted-es)
- [WhatsApp messaging permission](https://developers.facebook.com/docs/permissions/reference/whatsapp_business_messaging/)
- [WhatsApp management permission](https://developers.facebook.com/docs/permissions/reference/whatsapp_business_management/)
- [Business management permission](https://developers.facebook.com/docs/permissions/reference/business_management/)

## Internal test asset setup

1. Sign in to `https://admin.konnector.bakayise.com` using the verified platform administrator account.
2. Open **Internal WhatsApp test diagnostics**. The page reports credential presence without exposing any credential value.
3. Enter the test WABA ID, phone number ID, Meta test sender number in E.164 format, and approved recipient phone number(s) in E.164 format. Only test assets belong here.
4. Save the configuration. Konnector creates an isolated internal review workspace; the browser does not accept or store the Meta access token.
5. Run **Test Meta connection and webhook subscription**, then **Sync Meta templates**. Use the displayed sanitized error code and status if Meta rejects a request.
6. Open the main Konnector app. Select the review workspace, add or locate the recipient, record consent only if it was actually obtained, and use only the Meta-synchronized approved template or a free-form reply within a real customer-initiated 24-hour window.

The server uses the existing `META_SYSTEM_USER_TOKEN` in the Firebase `KONNECTOR_SECRETS` Secret Manager bundle. The connection check verifies whether that credential can see the configured test WABA. It is not used as a universal customer token. Do not paste credentials into a browser, ticket, recording, or chat.

## Screen recording script

Use a dedicated Meta test WABA, approved test recipient, reviewer account, and disposable Konnector review workspace. Before recording, confirm the authorized test number and current Meta development-mode restrictions. Never show secret settings or the system-user token.

1. Sign in to Konnector and show the selected review workspace and the WhatsApp connection metadata.
2. Open **Message Templates**. Show the difference between a local draft and a template returned by Meta. Synchronize statuses before showing approval.
3. Open **Unified Inbox**, select a test contact with genuine recorded permission, choose a Meta-approved template, enter its parameters, and send to the approved test recipient.
4. Show the actual Meta provider message identifier and the message initially marked sent. Wait for the webhook to update it to delivered/read if Meta emits those statuses.
5. Reply from the approved test recipient's WhatsApp account. Show the inbound message created from the real webhook, then send a free-form reply while the actual 24-hour window is open.
6. Open the admin diagnostics to show the last inbound event, outgoing status, WABA subscription, template sync, and sanitized errors. Never expose full recipient numbers to a public recording unless they are designated test numbers and disclosure is acceptable.
7. Show **Data Deletion** request instructions. For a deletion demonstration, use a synthetic disposable workspace only and report the actual request state.
8. If any live test asset, permission, Meta webhook, or status is unavailable, stop at that step and explain the limitation. Do not use the **Simulate Inbound (Test)** button as evidence of a live WhatsApp message; simulated records are marked `SIMULATED`.

## App Review justification drafts

**`whatsapp_business_messaging`:** Konnector is a multi-tenant communications platform. A workspace administrator connects that workspace's authorized WhatsApp Business phone number, and workspace members with messaging roles use Konnector's Unified Inbox or scoped API to send customer-requested replies and approved templates. Konnector receives message and delivery-status webhooks to display the conversation and delivery state within the same workspace. Message sending is restricted to the connected workspace, valid recipient, applicable consent, the 24-hour service window for free-form replies, and Meta-approved templates outside that window.

**`whatsapp_business_management`:** Konnector uses this permission to discover the phone numbers associated with an explicitly authorized WABA and to list and manage its WhatsApp message templates. Workspace administrators synchronize provider status and rejection information, submit approved-category template drafts to Meta for review, and manage templates returned for that WABA. Template approval decisions remain controlled by Meta.

**`business_management`:** Do not submit this justification unless a current implementation calls a specific Meta business-management endpoint that requires this permission. The hosted onboarding token-discovery work is not enabled as a customer onboarding route in the current review demo.

These drafts describe intended use; they are not proof of successful live operation, advanced access, business verification, or Meta approval.

## Current readiness and manual items

- Frontend onboarding remains disabled. There is no public manual customer-token entry flow.
- The admin-only internal configuration accepts IDs and allowlisted test recipients; the token remains in Secret Manager.
- The Meta test WABA IDs and approved recipient numbers must be supplied by the operator in the admin portal.
- The existing system-user token's access to those exact assets must pass the admin connection check before a live send can be attempted.
- No real live message or template API result should be claimed until observed in the app and correlated with Meta's response/webhook.
- The JavaScript Signup flow and hosted signup flow remain separate. Do not use a hosted redirect as proof of authorization, or enable onboarding based on the JavaScript SDK contract.
- The retention scheduler remains in dry-run mode. Destructive retention is not active.
- App Review, business verification, public business identity, reviewer credentials, and any Meta-mandated access level are controlled by Meta and remain outstanding until confirmed in Meta Developers/Business Settings.
