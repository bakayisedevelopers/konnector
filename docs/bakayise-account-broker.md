# Bakayise central Firebase account flow for Konnector

## Confirmed product configuration

- Product ID: `bakayise-konnector`
- Product Firebase project: `bakayise-konnector`
- Production product origin: `https://konnector.bakayise.com`
- Callback URL: `https://konnector.bakayise.com/auth/bakayise/callback`
- Firebase Hosting sites in that project: `bakayise-konnector` (`https://bakayise-konnector.web.app`) and `bakayise-konnector-admin` (`https://bakayise-konnector-admin.web.app`). The separate admin custom origin is `https://admin.konnector.bakayise.com`; the central product record should use the main Konnector origin above.

The Firebase client configuration and a read-only Firebase Hosting sites query both identify `bakayise-konnector`. There is no checked-in `.firebaserc`, so deployment aliases are not being changed. The custom main origin is the one already used as Konnector's production website.

## Product-side flow

Konnector keeps its existing Firebase app, Auth instance, Firestore project, security rules, local user IDs, and role data. The central account broker is initialized as a separate named Firebase app from public `VITE_BAKAYISE_FIREBASE_*` values and calls Firebase Functions in `us-central1`. It does not create a central Auth or Firestore client in Konnector.

For Bakayise sign-in, Konnector creates a 256-bit random state with Web Crypto, stores only that state and flow metadata in `sessionStorage`, and redirects to:

```text
https://bakayise.com/account?product=bakayise-konnector&state=<state>
```

At `/auth/bakayise/callback`, Konnector compares the returned state with the saved value before calling `exchangeProductSignIn`. It removes callback query parameters from the address bar before the callable exchange, keeps the one-use code only in memory, and passes the returned custom token directly to Konnector's `signInWithCustomToken`. It does not log or persist either token or code. For a link return, it checks the resulting local Firebase UID against the original UID and signs out if they differ.

For an existing Konnector account, the **I already have a Konnector account — link it first** route requires sign-in and fresh reauthentication using the current Google or email/password method. Konnector then sends only that user's freshly refreshed local Firebase ID token to `startProductLink`. It stores the random state and original local UID in `sessionStorage` and places the one-use `linkCode` only in the account URL fragment:

```text
https://bakayise.com/account?product=bakayise-konnector&state=<state>#linkCode=<linkCode>
```

The Bakayise account page must reauthenticate the central account and explicitly confirm the link before calling `completeProductLink`. It must then return through the registered Konnector callback with a one-use sign-in code and the same state.

## Product data and authorization

- Legacy Google and email/password sign-in remain available.
- Konnector authorizes by its local Firebase UID, workspace member documents, and product roles.
- `bakayiseUid`, `bakayiseDisplayName`, and `bakayiseEmail` are never used to grant workspace membership or platform administrator access. Display name and email claims are only defaults when Konnector creates missing local profile/member data; existing product records are not overwritten.
- Product Firestore rules still require product-local verified email and local workspace roles. No rules or server token verification were weakened.
- Linking does not merge two Konnector UIDs. On conflict, Konnector stops without moving data. A duplicate-account merge would need a trusted, auditable server migration with proof of control of both accounts and a record-by-record ownership plan. Candidate records include `/users/{uid}`, `/users/{uid}/private/profile`, `workspaces/{workspaceId}.ownerId`, `workspaces/{workspaceId}/members/{uid}`, and UID references such as `createdBy`, `actorUid`, `senderUid`, or `assignedToUid` in workspace data.

## Required central setup

The central Firebase project is `bakayise-company`. This product repository does not contain or configure the central broker callables or product registry. A central operator must create a server-controlled `productIntegrations/bakayise-konnector` record with the verified project ID and callback origin/URL above, configure its custom-token signer, and grant the central callable runtime the required cross-project IAM signing permission on the product signer. Until that record and IAM permission are configured, the central callable is expected to return setup-required; Konnector displays a safe setup message and leaves the local account data unchanged.

For local frontend builds, fill the public configuration in the ignored root `.env` file (the values are public Firebase web configuration, not private credentials):

```dotenv
VITE_BAKAYISE_FIREBASE_API_KEY=
VITE_BAKAYISE_FIREBASE_AUTH_DOMAIN=
VITE_BAKAYISE_FIREBASE_PROJECT_ID=bakayise-company
VITE_BAKAYISE_FIREBASE_APP_ID=
VITE_BAKAYISE_FIREBASE_MESSAGING_SENDER_ID=
VITE_BAKAYISE_FIREBASE_STORAGE_BUCKET=
```

Do not put service-account credentials, token-signing material, or private keys in these variables. The central callable owns signing and product registry validation.

## Verification status

The repository implements the broker client flow and the Firebase Hosting SPA callback route. Compilation can be verified locally. End-to-end sign-in and account linking require the central Firebase public config, deployed central callables, product integration record, and cross-project IAM signer permission. No Firebase Console configuration or deployment is performed by this product-repository change.
