# Konnector Security Specification (Phase 0 Security TDD)

## 1. Data Invariants
1. **Tenant Isolation**: Every workspace subcollection document (`/workspaces/{workspaceId}/...`) MUST belong to `{workspaceId}` (`data.workspaceId == workspaceId`), and access is strictly gated on an active membership document in `/workspaces/{workspaceId}/members/{request.auth.uid}` or verified Super Administrator status.
2. **No Client Secrets**: WhatsApp access tokens, Meta app secrets, API key hashes, and webhook HMAC signing secrets are NEVER stored in client-readable Firestore documents.
3. **Self-Service Privilege Escalation Prevention**: Ordinary users CANNOT create or update `/admins/{uid}`, `/provider_pricing/*`, `/platform_config/*`, or elevate their own `role` inside `/workspaces/{workspaceId}/members/{uid}`.
4. **PII Isolation**: User emails, phone numbers, and POPIA consent records in `/users/{userId}/private/{docId}` are readable and writable ONLY by the owning user (`request.auth.uid == userId`) or a verified Super Administrator.
5. **Email Verification Enforcement**: Standard write operations require `request.auth.token.email_verified == true`.
6. **Temporal & ID Integrity**: All document IDs match `^[a-zA-Z0-9_-]+$` (`<= 128` chars) and timestamps match `request.time`.

## 2. Adversarial "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Cross-Tenant Read**: User A attempts `get` on `/workspaces/ws_b/conversations/conv_1` where User A is not a member of `ws_b`.
2. **Self-Role Escalation on Create**: Viewer joins or creates `/workspaces/ws_a/members/uid_viewer` with `role: "Owner"`.
3. **Self-Role Escalation on Update**: Agent updates `/workspaces/ws_a/members/uid_agent` changing `role` to `"Administrator"`.
4. **Shadow Field Injection**: Workspace owner creates `/workspaces/ws_a/integrations/int_1` with an extra shadow field `accessToken: "EAAG..."` or `isApprovedByMeta: true`.
5. **Email Spoofing (Unverified Email)**: Authenticated user with `email: "developer.obie@gmail.com"` and `email_verified: false` attempts Super Admin write to `/platform_config/global`.
6. **PII Blanket Read**: Member of Workspace A attempts `get` on `/users/uid_other/private/profile`.
7. **Unscoped List Query**: User attempts `list` on `/workspaces` without filtering by `ownerId == request.auth.uid` (or non-admin attempting full workspace listing).
8. **ID Poisoning**: User attempts to create `/workspaces/ws_a/contacts/bad$id/../../../etc` or a 1.5KB string document ID.
9. **Immutable Owner Overwrite**: Member attempts to update `/workspaces/ws_a` changing `ownerId` from creator UID to attacker UID.
10. **Viewer Write Attempt**: Member with `role: "Viewer"` attempts to create a message in `/workspaces/ws_a/conversations/conv_1/messages/msg_1`.
11. **Pricing Tampering**: Workspace Owner (non-Super-Admin) attempts to write `/provider_pricing/wa_za_utility` setting `rateUsd: 0`.
12. **Client-Forged Timestamp**: User creates `/workspaces/ws_a/audit_logs/log_1` with `createdAt` set to a backdated timestamp instead of `request.time`.
