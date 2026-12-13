import { chromium } from 'playwright';
import { createInterface } from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { stdin, stdout } from 'node:process';
import { mkdir, rename } from 'node:fs/promises';
import path from 'node:path';

const APP_URL = process.env.KONNECTOR_RECORDING_URL || 'https://konnector.bakayise.com';
const WORKSPACE_NAME = 'Konnector Meta Review Test Workspace';
const VIDEO_DIR = path.resolve(process.env.KONNECTOR_RECORDING_DIR || 'recordings');
const WAIT_FOR_SEND_MS = 3 * 60 * 1000;
const WAIT_FOR_STATUS_MS = 3 * 60 * 1000;
const WAIT_FOR_REPLY_MS = 15 * 60 * 1000;
const VIEWPORT = { width: 1920, height: 1080 };

const terminal = createInterface({ input: stdin, output: stdout });

function prompt(message) {
  return terminal.question(`\n${message}\nPress Enter when ready. `);
}

function timeTag() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

async function visible(locator) {
  try {
    return await locator.isVisible();
  } catch {
    return false;
  }
}

async function openInternalInbox(page) {
  const openConsole = page.getByRole('button', { name: 'Open Console', exact: true }).first();
  if (await visible(openConsole)) await openConsole.click();

  const workspacePicker = page.getByLabel('Workspace').first();
  await workspacePicker.waitFor({ state: 'visible', timeout: 60_000 });
  const options = await workspacePicker.locator('option').evaluateAll((items) =>
    items.map((item) => ({ label: item.textContent?.trim() || '', value: item.value }))
  );
  const internalWorkspace = options.find((option) => option.label.includes(WORKSPACE_NAME));
  if (!internalWorkspace) {
    throw new Error(`The signed-in account does not have the expected internal workspace: ${WORKSPACE_NAME}.`);
  }
  await workspacePicker.selectOption(internalWorkspace.value);

  const inboxButton = page.getByRole('button', { name: 'Unified Inbox', exact: true });
  await inboxButton.waitFor({ state: 'visible', timeout: 30_000 });
  await inboxButton.click();
  await page.getByRole('heading', { name: 'Unified Inbox', exact: true }).waitFor({ state: 'visible', timeout: 30_000 });
}

async function addRecordingOverlay(page) {
  await page.addInitScript(() => {
    const emailPattern = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
    const phonePattern = /\+\s?\d[\d\s().-]{6,}\d/;
    const redact = () => {
      if (!document.body) return;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const text = node.textContent || '';
        if (!emailPattern.test(text) && !phonePattern.test(text)) continue;
        const element = node.parentElement;
        if (!element || element.closest('[data-konnector-caption="true"]')) continue;
        element.style.filter = 'blur(7px)';
      }
      document.querySelectorAll('input[type="email"], input[type="password"], input[type="tel"]').forEach((input) => {
        input.style.filter = 'blur(8px)';
      });
      document.querySelectorAll('input').forEach((input) => {
        if (phonePattern.test(input.value || '')) input.style.filter = 'blur(8px)';
      });
    };
    const install = () => {
      redact();
      new MutationObserver(() => requestAnimationFrame(redact)).observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install, { once: true });
    else install();
  });
  await page.evaluate(() => {
    let caption = document.querySelector('[data-konnector-caption="true"]');
    if (!caption) {
      caption = document.createElement('div');
      caption.dataset.konnectorCaption = 'true';
      caption.setAttribute('aria-hidden', 'true');
      Object.assign(caption.style, {
        position: 'fixed',
        left: '50%',
        bottom: '24px',
        transform: 'translateX(-50%)',
        zIndex: '2147483647',
        maxWidth: 'calc(100vw - 48px)',
        padding: '12px 20px',
        borderRadius: '12px',
        color: '#fff',
        background: 'rgba(12, 22, 17, 0.94)',
        border: '1px solid rgba(190, 242, 100, 0.35)',
        font: '600 16px/1.35 system-ui, sans-serif',
        textAlign: 'center',
        boxShadow: '0 12px 40px rgba(0,0,0,.28)',
        pointerEvents: 'none',
      });
      document.body.appendChild(caption);
    }
    caption.textContent = 'Konnector · WhatsApp App Review demonstration';
  });
}

async function setCaption(page, text) {
  await page.evaluate((captionText) => {
    const caption = document.querySelector('[data-konnector-caption="true"]');
    if (caption) caption.textContent = captionText;
  }, text);
}

async function readVisibleMessages(page) {
  return page.locator('p.whitespace-pre-wrap').evaluateAll((paragraphs) =>
    paragraphs.map((paragraph) => {
      const group = paragraph.parentElement?.parentElement;
      const status = group?.nextElementSibling?.textContent?.trim() || '';
      return {
        direction: group?.classList.contains('items-end') ? 'outbound' : 'inbound',
        status,
        simulated: /\bSIMULATED\b/i.test(status),
        text: paragraph.textContent?.trim() || '',
      };
    })
  );
}

async function waitForMessage(page, predicate, timeoutMs, failureMessage) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const messages = await readVisibleMessages(page);
    const result = predicate(messages);
    if (result) return result;
    await page.waitForTimeout(1000);
  }
  throw new Error(failureMessage);
}

function isMetaSendResponse(response) {
  try {
    return new URL(response.url()).pathname === '/api/messages/send' && response.request().method() === 'POST';
  } catch {
    return false;
  }
}

async function assertRealMetaSend(response, description) {
  const result = await response.json().catch(() => ({}));
  if (!response.ok() || result.isSimulated !== false || result.source !== 'meta' || !result.providerMessageId) {
    throw new Error(`${description} was not confirmed as a real Meta API send. Do not submit this recording as successful evidence.`);
  }
}

function convertToMp4(webmPath, mp4Path) {
  const result = spawnSync(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y', '-i', webmPath,
    '-an', '-c:v', 'libx264', '-preset', 'medium', '-crf', '21',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4Path,
  ], { encoding: 'utf8' });
  return result;
}

async function main() {
  if (!stdin.isTTY || !stdout.isTTY) {
    throw new Error('Run this script from an interactive terminal so you can sign in and perform the live WhatsApp steps yourself.');
  }

  console.log('Preflight — do not record until these are true:');
  console.log('• You can sign in with an authorized Konnector test account.');
  console.log('• The internal WhatsApp test workspace is configured and the Meta connection is verified.');
  console.log('• A Meta-approved template is synchronized and the recipient is allowlisted with genuine consent recorded.');
  console.log('• Your personal WhatsApp is available so you can reply during the recording.');
  console.log('Credentials and browser authentication state are held in memory only; the script never writes them to disk or prints them.');
  await prompt('If any preflight item is missing, cancel with Ctrl+C. Otherwise continue to the sign-in window.');

  await mkdir(VIDEO_DIR, { recursive: true });
  const browser = await chromium.launch({ headless: false });
  let loginContext;
  let recordingContext;
  let recordingPage;
  let recordingVideo;
  let flowComplete = false;
  let failure = null;
  let webmPath = '';
  let mp4Path = '';

  try {
    loginContext = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
    const loginPage = await loginContext.newPage();
    await loginPage.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await prompt('In the visible browser, sign in manually. When you are signed in to Konnector, return to the terminal and continue. This sign-in phase is not recorded.');
    await openInternalInbox(loginPage);

    // Firebase Auth persists in IndexedDB. Keep this snapshot in memory only; never write it to disk.
    const authState = await loginContext.storageState({ indexedDB: true });
    await loginContext.close();
    loginContext = undefined;

    recordingContext = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: 1,
      colorScheme: 'light',
      storageState: authState,
      recordVideo: { dir: VIDEO_DIR, size: VIEWPORT },
    });
    recordingPage = await recordingContext.newPage();
    recordingVideo = recordingPage.video();
    await addRecordingOverlay(recordingPage);
    await recordingPage.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await openInternalInbox(recordingPage);
    await setCaption(recordingPage, 'Signed in with an authorized test account · credentials withheld');

    await prompt('Recording is active. Select or create a conversation only for the allowlisted recipient. If needed, record genuine opt-in in Contacts. Choose Template and select the approved Meta-synced template with its parameters. Do not use “Simulate Inbound”. Press Enter here when the correct conversation and template are ready.');

    const outboundBefore = await readVisibleMessages(recordingPage);
    const sendResponseWait = recordingPage.waitForResponse(isMetaSendResponse, { timeout: WAIT_FOR_SEND_MS })
      .then((response) => ({ response }))
      .catch((error) => ({ error }));
    await setCaption(recordingPage, 'Sending the approved template through Meta WhatsApp Cloud API');
    await prompt('Click “Send Approved Template” once in the browser. Wait for the request to finish, then return here.');
    const sendResult = await sendResponseWait;
    if (sendResult.error) throw new Error('No Meta message-send request was observed. Check that the approved template was sent from the unified inbox.');
    await assertRealMetaSend(sendResult.response, 'Template message');

    const templateMessage = await waitForMessage(
      recordingPage,
      (messages) => messages.length > outboundBefore.length && messages.at(-1)?.direction === 'outbound' && !messages.at(-1)?.simulated,
      30_000,
      'The outgoing message was accepted by Meta, but did not appear in the inbox during the recording.'
    );
    await setCaption(recordingPage, 'Meta accepted the template · waiting for delivery status');
    const deliveredTemplate = await waitForMessage(
      recordingPage,
      (messages) => {
        const latest = messages.at(-1);
        if (latest?.direction === 'outbound' && /\bfailed\b/i.test(latest.status)) throw new Error('Meta reported the template message as failed.');
        return latest?.direction === 'outbound' && !latest.simulated && /\b(delivered|read)\b/i.test(latest.status) ? latest : null;
      },
      WAIT_FOR_STATUS_MS,
      'Meta accepted the template request, but no delivered/read status appeared before timeout. Do not claim delivery.'
    );
    await setCaption(recordingPage, `Template delivery confirmed by Meta: ${/\bread\b/i.test(deliveredTemplate.status) ? 'read' : 'delivered'}`);

    const replyTag = `Konnector live review reply ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
    console.log(`\nReply phrase for your personal WhatsApp: ${replyTag}`);
    console.log('Send that exact short phrase from the authorized recipient phone. In Konnector, select the new inbound thread if it appears separately.');
    await setCaption(recordingPage, 'Waiting for your real WhatsApp reply to arrive through the Meta webhook');
    await prompt('Reply from your personal WhatsApp with the phrase printed above. Select the new inbound thread in Konnector if needed, then press Enter after the reply is visible.');
    const inboundMessage = await waitForMessage(
      recordingPage,
      (messages) => messages.find((message) => message.direction === 'inbound' && !message.simulated && message.text === replyTag && /\b(delivered|read)\b/i.test(message.status)) || null,
      WAIT_FOR_REPLY_MS,
      'The real reply was not visible as an inbound, non-simulated message in the inbox before timeout.'
    );
    await setCaption(recordingPage, 'Incoming reply received in Konnector from the Meta webhook');

    const responseBefore = await readVisibleMessages(recordingPage);
    const replySendWait = recordingPage.waitForResponse(isMetaSendResponse, { timeout: WAIT_FOR_SEND_MS })
      .then((response) => ({ response }))
      .catch((error) => ({ error }));
    await setCaption(recordingPage, 'Replying directly from the Konnector unified inbox');
    await prompt('In the browser, choose Text, enter a brief reply, and click Send once. Wait for the request to finish, then return here.');
    const replySendResult = await replySendWait;
    if (replySendResult.error) throw new Error('No Meta message-send request was observed for the inbox reply.');
    await assertRealMetaSend(replySendResult.response, 'Inbox reply');
    await waitForMessage(
      recordingPage,
      (messages) => messages.length > responseBefore.length && messages.at(-1)?.direction === 'outbound' && !messages.at(-1)?.simulated,
      30_000,
      'The Meta-accepted reply did not appear in the inbox during the recording.'
    );
    const deliveredReply = await waitForMessage(
      recordingPage,
      (messages) => {
        const latest = messages.at(-1);
        if (latest?.direction === 'outbound' && /\bfailed\b/i.test(latest.status)) throw new Error('Meta reported the inbox reply as failed.');
        return latest?.direction === 'outbound' && !latest.simulated && /\b(delivered|read)\b/i.test(latest.status) ? latest : null;
      },
      WAIT_FOR_STATUS_MS,
      'The inbox reply was accepted by Meta, but no delivered/read status appeared before timeout.'
    );
    await setCaption(recordingPage, `Inbox reply delivery confirmed by Meta: ${/\bread\b/i.test(deliveredReply.status) ? 'read' : 'delivered'}`);
    await prompt('All live steps are visible. Press Enter to stop and save the recording.');
    flowComplete = true;
  } catch (error) {
    failure = error instanceof Error ? error.message : 'Recording stopped unexpectedly.';
  } finally {
    const stem = `meta-whatsapp-review-${timeTag()}${flowComplete ? '' : '-incomplete'}`;
    try {
      if (recordingContext) await recordingContext.close();
      if (recordingVideo) {
        const recordedPath = await recordingVideo.path();
        webmPath = path.join(VIDEO_DIR, `${stem}.webm`);
        await rename(recordedPath, webmPath);
        mp4Path = path.join(VIDEO_DIR, `${stem}.mp4`);
        const conversion = convertToMp4(webmPath, mp4Path);
        if (conversion.error || conversion.status !== 0) mp4Path = '';
      }
    } catch {
      // Preserve an incomplete status instead of claiming a verified video export.
      flowComplete = false;
    }
    if (loginContext) await loginContext.close().catch(() => {});
    await browser.close().catch(() => {});
    terminal.close();
  }

  if (failure) {
    console.error(`Recording incomplete: ${failure}`);
    if (webmPath) console.error(`Partial WebM saved: ${webmPath}`);
    if (mp4Path) console.error(`Partial MP4 saved: ${mp4Path}`);
    console.error('Do not submit an incomplete recording as proof of successful delivery.');
    process.exitCode = 1;
    return;
  }
  if (mp4Path) console.log(`\nVerified live-flow MP4 saved: ${mp4Path}`);
  else if (webmPath) console.log(`\nLive-flow WebM saved: ${webmPath}. Install FFmpeg and convert it to MP4 if required.`);
  else throw new Error('The video file could not be saved.');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Recording setup failed.');
  terminal.close();
  process.exitCode = 1;
});
