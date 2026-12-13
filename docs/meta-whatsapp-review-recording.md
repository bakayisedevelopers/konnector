# WhatsApp App Review recording

The recording helper is `scripts/record-meta-review-whatsapp.mjs`. It records the deployed Konnector UI at 1920×1080, watches the real `/api/messages/send` responses and inbox status updates, waits for a real WhatsApp reply, and exports MP4 with FFmpeg when available. It does not click the inbound simulation control or fabricate Meta responses.

## Requirements before recording

- Sign in with an authorized Konnector test account that can access `Konnector Meta Review Test Workspace`.
- In the admin portal’s WhatsApp test lab, confirm the server-side Meta credential, WABA, phone number, and authorized recipient are configured. Run the connection check and verify the WABA subscription.
- In the test workspace, synchronize a template whose Meta approval status is `APPROVED`.
- Use only a recipient allowed by the internal test account and Meta test asset. Record the recipient’s genuine consent in Contacts before initiating a template message.
- Have the authorized recipient phone available to receive the template and send the reply while the recording is running.
- Ensure the Meta webhook `messages` field is subscribed and the public endpoint is receiving events.

If any of these are missing, fix them before recording. The recorder deliberately stops when the workspace is missing, the send is not confirmed by Meta, the status is not delivered/read, or the unique real inbound reply is not visible.

## Install and run locally

Run from the Konnector repository root with Node.js 20 or newer:

```sh
npm ci --legacy-peer-deps
npx playwright install chromium
npm run meta:review-record
```

The project has existing npm peer-dependency conflicts, so use `--legacy-peer-deps` when installing from the lockfile. MP4 conversion requires FFmpeg in `PATH` (`ffmpeg -version` should work). Install it with `brew install ffmpeg` on macOS, `sudo apt-get install ffmpeg` on Debian/Ubuntu, or `winget install Gyan.FFmpeg` on Windows. Without FFmpeg, the script retains the Playwright WebM recording.

## Recording steps

1. The script opens a visible browser and first gives you an **unrecorded** sign-in phase. Sign in yourself; do not paste credentials into the terminal or chat. The Firebase authentication snapshot is transferred to the recording context in memory only and is never written to disk.
2. The script selects the internal test workspace and opens Unified Inbox. The recording starts after sign-in so it does not capture credentials. Email addresses and E.164 phone numbers are blurred in the recorded page.
3. In the recording browser, select or create the conversation for the authorized recipient. If you create a contact, record actual opt-in evidence in Contacts. Select the approved Meta-synchronized template and enter its parameters.
4. Return to the terminal and press Enter to arm the send check. Click **Send Approved Template** exactly once. The helper requires a successful response with `source: meta`, a provider message ID, and a real delivered/read status before continuing.
5. The terminal prints a unique, non-sensitive reply phrase. Send that exact phrase from the authorized recipient’s WhatsApp. Select the new inbound thread in Konnector if it appears separately, then return to the terminal. The helper requires the phrase to appear as an inbound message without the `SIMULATED` marker.
6. In Unified Inbox, choose **Text**, type a short response, and click **Send** once. The helper verifies the Meta API response and delivered/read status.
7. Press Enter when prompted to finish. The video is written to the ignored `recordings/` directory. A file with `-incomplete` in its name is not suitable as evidence of successful delivery.

Use only the isolated review workspace. Keep other customer tabs closed, avoid including unrelated records, and do not click **Simulate Inbound (Test)** during this demonstration. The personal phone and its notifications are not recorded; only the actual reply displayed in Konnector is captured.

## Current environment result

The Cloud workspace has Playwright, Chromium, and FFmpeg installed, but it has no display (`DISPLAY` is unset), and the interactive desktop controller failed to initialize. The deployed app loads, but a fresh browser is unauthenticated. No live message was sent and no screen recording was made from Cloud. Use the local steps above after confirming the test account, template, recipient, consent, and webhook readiness.
