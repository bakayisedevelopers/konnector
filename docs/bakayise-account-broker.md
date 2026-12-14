# Bakayise account broker for Konnector

## Product configuration

- Central Firebase project: `bakayise-company`
- Konnector Firebase project: `bakayise-konnector`
- Product ID: `bakayise-konnector`
- Main workspace app: `https://konnector.bakayise.com`
- Admin app: `https://admin.konnector.bakayise.com`
- Callback path on both apps: `/auth/bakayise/callback`
- Firebase Hosting sites: `bakayise-konnector` and `bakayise-konnector-admin`
- Functions region used by the central client: `us-central1`

Both web apps use the same Konnector Firebase Auth project and the same built frontend. Their origins are allowlisted by the deployed central broker. The Firebase Hosting configuration rewrites the callback path on both Hosting sites to the SPA entry point.

## Automatic background account connection

Konnector keeps its existing Firebase Auth user, UID, Firestore records, workspaces, memberships, roles, and rules. When a verified Konnector session is restored or created, the app sends a refreshed Konnector ID token to the central `connectAuthenticatedProductSession` callable. Passwords and provider credentials are never sent from Konnector to central Auth.

The central function verifies the token against the fixed `bakayise-konnector` project and requires a verified email. If a central Auth identity already exists for that email, it records the UID mapping immediately. If not, it stores a server-only pending Konnector UID keyed by a hash of the verified email. When the user later creates or opens the shared account, the central handoff consumes that pending mapping and retains the existing Konnector UID. Firestore client rules deny access to pending-link records.

Connection failures are silent and do not block Konnector access or change workspace roles. Different legacy passwords are not copied or changed; mapped Konnector accounts receive product-scoped custom tokens. Accounts with different verified email addresses or conflicting UID mappings need a separate recovery decision. Product sign-out clears any old central Auth session left by the earlier implementation.

## Shared account handoff to Konnector

Konnector generates a 256-bit random state, stores the state and `intent` in `sessionStorage`, and opens:

```text
https://bakayise.com/account?product=bakayise-konnector&state=<state>&origin=<current-origin>&intent=signin|signup
```

The account page passes the selected intent to `beginProductSignIn`. The deployed central function allowlists callback origins, requires a verified shared account, consumes a pending Konnector UID for that verified email if one exists, and stores the product ID, intent, state, origin, target product UID, and five-minute expiry with the one-use code. The callback receives `code` and `state`; the central function does not return an `intent` query parameter because the intent is bound to the server-side code record.

At `/auth/bakayise/callback`, Konnector validates the saved state, expiry, and product before exchanging anything, then removes callback query parameters. If a Konnector user is already signed in, the client refreshes that user's ID token and sends it with the code to `exchangeProductSignIn`. The central function verifies the token and uses that exact local UID. Konnector checks the returned custom token UID before signing in, then Firebase validates the token signature.

The central code enforces intent:

- `signin` with no mapped or pending Konnector account and no authenticated Konnector ID token returns an error before creating a product account.
- `signup` with no existing Konnector session creates only the selected Konnector product identity. It does not create users in other products.
- If a recent authenticated Konnector session is supplied, the exchange preserves that UID for either intent.

The `bakayiseUid`, `bakayiseDisplayName`, and `bakayiseEmail` claims are identity metadata only. They do not grant product access, membership, roles, or administrator permissions.

## Build configuration

The product client uses `VITE_FIREBASE_API_KEY` for Konnector and public `VITE_BAKAYISE_FIREBASE_*` web configuration for the separate central Firebase app. These are client configuration values, not service-account credentials. `.env.example` lists the expected names. Keep actual local build configuration in ignored `.env` files or deployment environment settings; do not commit them. Never put private keys or service-account credentials in Vite variables.

## Central setup verification

Deploy the central `connectAuthenticatedProductSession`, `beginProductSignIn`, and `exchangeProductSignIn` functions before deploying the Konnector client changes. `productIntegrations/bakayise-konnector` must remain enabled with `firebaseProjectId: "bakayise-konnector"` and `customTokenSignerServiceAccount` set to a service account in the Konnector project.

The product integration document and token-signing permission were configured during the Cloud Shell setup. Recheck the callable logs after deployment if the callback reports a configuration error.

To enable full SSO, a central project operator must:

1. Create `productIntegrations/bakayise-konnector` with `enabled: true`, the confirmed Firebase project ID `bakayise-konnector`, and the selected Konnector service-account email in `customTokenSignerServiceAccount`.
2. Grant the central Functions runtime service account `roles/iam.serviceAccountTokenCreator` on that Konnector service account.
3. Verify the callable can mint a custom token for the Konnector project, then test both `signin` (mapped identity only) and `signup` (selected product only).

No Konnector Firebase Auth UID, workspace, role, membership, Firestore record, or security rule should be changed to enable this setup.
