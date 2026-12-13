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

## Automatic connection after Konnector authentication

Konnector keeps its existing local Firebase Auth user, UID, Firestore records, workspaces, memberships, roles, and rules. After Google or email/password sign-in or sign-up, the app attempts to authenticate the same identity in `bakayise-company`, then calls the central `linkAuthenticatedProductAccount` callable with `productId: "bakayise-konnector"` and a freshly refreshed Konnector ID token.

The Google flow uses the Google credential from the successful Konnector sign-in. The email/password flow authenticates against Bakayise with the same credential; it creates a central identity when no central account exists for that credential. The central callable verifies both authenticated identities, requires recent authentication, checks their email addresses agree, and transactionally records the central UID ↔ product UID association. Matching email alone does not authorize the link. Conflicts fail without merging or changing Konnector workspace data.

Connection failures are returned as a non-blocking warning and do not assign Konnector roles or memberships. Konnector access remains based on the local UID and local workspace authorization. Product sign-out also signs out the separate central Firebase Auth session.

## Bakayise-initiated sign-in and sign-up

Konnector generates a 256-bit random state, stores the state and `intent` in `sessionStorage`, and opens:

```text
https://bakayise.com/account?product=bakayise-konnector&state=<state>&origin=<current-origin>&intent=signin|signup
```

The account page passes the selected intent to `beginProductSignIn`. The deployed central function allowlists callback origins, requires a verified Bakayise account, and stores the product ID, intent, state, origin, target product UID, and five-minute expiry with the one-use code. The callback receives `code` and `state`; the central function does not return an `intent` query parameter because the intent is bound to the server-side code record.

At `/auth/bakayise/callback`, Konnector validates the saved state, expiry, and product before exchanging anything, then removes callback query parameters. If a Konnector user is already signed in, the client refreshes that user's ID token and sends it with the code to `exchangeProductSignIn`. The central function verifies the token and uses that exact local UID. Konnector checks the returned custom token UID before signing in, then Firebase validates the token signature.

The central code enforces intent:

- `signin` with no mapped Konnector account and no authenticated Konnector ID token returns a setup/sign-in error before creating a product account.
- `signup` with no existing Konnector session creates only the selected Konnector product identity. It does not create users in other products.
- If a recent authenticated Konnector session is supplied, the exchange preserves that UID for either intent.

The `bakayiseUid`, `bakayiseDisplayName`, and `bakayiseEmail` claims are identity metadata only. They do not grant product access, membership, roles, or administrator permissions.

## Build configuration

The product client uses `VITE_FIREBASE_API_KEY` for Konnector and public `VITE_BAKAYISE_FIREBASE_*` web configuration for the separate central Firebase app. These are client configuration values, not service-account credentials. `.env.example` lists the expected names. Keep actual local build configuration in ignored `.env` files or deployment environment settings; do not commit them. Never put private keys or service-account credentials in Vite variables.

## Central setup verification

The central project has active `beginProductSignIn`, `exchangeProductSignIn`, and `linkAuthenticatedProductAccount` callables in `us-central1`. The deployed function source confirms that `productIntegrations/bakayise-konnector` must exist with `enabled: true`, `firebaseProjectId: "bakayise-konnector"`, and `customTokenSignerServiceAccount` set to a service account in the Konnector project.

The Firestore REST lookup returned `404 NOT_FOUND` for `productIntegrations/bakayise-konnector`. The central Functions runtime service account (`102283784397-compute@developer.gserviceaccount.com`) has no `roles/iam.serviceAccountTokenCreator` binding on the Konnector service accounts or at the Konnector project level. Therefore the local-auth → central-account association callable is deployed, but full Bakayise-initiated Konnector SSO is blocked until the product integration record and signer IAM permission are configured.

To enable full SSO, a central project operator must:

1. Create `productIntegrations/bakayise-konnector` with `enabled: true`, the confirmed Firebase project ID `bakayise-konnector`, and the selected Konnector service-account email in `customTokenSignerServiceAccount`.
2. Grant the central Functions runtime service account `roles/iam.serviceAccountTokenCreator` on that Konnector service account.
3. Verify the callable can mint a custom token for the Konnector project, then test both `signin` (mapped identity only) and `signup` (selected product only).

No Konnector Firebase Auth UID, workspace, role, membership, Firestore record, or security rule should be changed to enable this setup.
