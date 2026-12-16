import React, { useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  KeyRound,
  Layers,
  MessageSquare,
  Moon,
  ShieldCheck,
  Sun,
  Webhook,
} from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext.tsx';
import { BrandMark } from './BrandMark.tsx';

interface LandingPageProps {
  isAuthenticated: boolean;
  onGetStarted: () => void;
  onSignIn: () => void;
  onOpenDocsPreview: () => void;
  onOpenLegal: (type: 'privacy' | 'terms') => void;
}

const API_BASE = 'https://europe-west1-bakayise-konnector.cloudfunctions.net/api/v1';

const CODE_SNIPPETS: Record<string, string> = {
  cURL: `curl -X POST ${API_BASE}/messages \\
  -H "Authorization: Bearer kn_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "channel": "whatsapp",
    "integrationId": "int_wa_primary",
    "to": "+27821234567",
    "type": "text",
    "content": {
      "text": "Your reservation has been confirmed."
    }
  }'`,
  'Node.js': `const response = await fetch("${API_BASE}/messages", {
  method: "POST",
  headers: {
    "Authorization": \`Bearer \${process.env.KONNECTOR_API_KEY}\`,
    "Content-Type": "application/json"
  },
  body: JSON.stringify({
    channel: "whatsapp",
    integrationId: "int_wa_primary",
    to: "+27821234567",
    type: "text",
    content: { text: "Your reservation has been confirmed." }
  })
});

const result = await response.json();`,
  'Firebase Functions': `import { onDocumentCreated } from "firebase-functions/v2/firestore";

export const notifyBooking = onDocumentCreated("bookings/{id}", async (event) => {
  const booking = event.data?.data();
  if (!booking) return;

  await fetch("${API_BASE}/messages", {
    method: "POST",
    headers: {
      "Authorization": \`Bearer \${process.env.KONNECTOR_API_KEY}\`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      channel: "whatsapp",
      integrationId: "int_wa_primary",
      to: booking.phone,
      type: "template",
      content: { templateName: "booking_confirmed", templateLanguage: "en_US" }
    })
  });
});`,
  Python: `import os, requests

res = requests.post(
    "${API_BASE}/messages",
    headers={
        "Authorization": f"Bearer {os.environ['KONNECTOR_API_KEY']}",
    },
    json={
        "channel": "whatsapp",
        "integrationId": "int_wa_primary",
        "to": "+27821234567",
        "type": "text",
        "content": {"text": "Your reservation has been confirmed."},
    },
    timeout=10,
)
print(res.status_code, res.json())`,
  PHP: `<?php
$ch = curl_init("${API_BASE}/messages");
curl_setopt_array($ch, [
    CURLOPT_POST => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => [
        "Authorization: Bearer " . getenv("KONNECTOR_API_KEY"),
        "Content-Type: application/json"
    ],
    CURLOPT_POSTFIELDS => json_encode([
        "channel" => "whatsapp",
        "integrationId" => "int_wa_primary",
        "to" => "+27821234567",
        "type" => "text",
        "content" => ["text" => "Your reservation has been confirmed."]
    ])
]);
$response = curl_exec($ch);`,
};

const FAQS = [
  {
    q: 'What can I do with Konnector today?',
    a: 'Konnector currently supports WhatsApp Business Cloud API workspaces, contact and consent records, approved message templates, a shared Messages inbox, workspace API keys, and webhooks. Other channels, AI tools, and automations are not available in the customer console yet.',
  },
  {
    q: 'How do I connect WhatsApp?',
    a: 'WhatsApp connections are available only in authorized workspaces at this time. Customer self-service connection setup and Meta Embedded Signup are not open yet. Contact Konnector support if your business needs an authorized workspace.',
  },
  {
    q: 'Can I send messages from my own application?',
    a: 'Yes. Use a workspace-scoped Konnector API key from a trusted server. The API checks workspace access, WhatsApp integration status, recipient consent, and Meta messaging rules. Do not place API keys in browser or mobile app code.',
  },
  {
    q: 'What appears in Messages?',
    a: 'The workspace inbox keeps inbound and outbound WhatsApp messages with their contact and conversation history. A valid inbound message opens or refreshes Meta’s 24-hour customer service window; outside that window, an approved template is required to start a business-initiated conversation.',
  },
  {
    q: 'How do WhatsApp message templates work?',
    a: 'Create a template draft in the workspace, add sample values for its variables, and submit it to Meta. Konnector synchronizes the provider status and rejection reason when available. Only Meta-approved templates can be used for template sends.',
  },
  {
    q: 'How do contacts and consent work?',
    a: 'Contacts belong to a workspace and hold the recipient details and consent or opt-out state used for messaging. Add only contacts who may lawfully receive your communications, keep those records up to date, and honor opt-outs.',
  },
  {
    q: 'What does Konnector PAYG billing cost?',
    a: 'Konnector currently meters WhatsApp messages at R0.08 per inbound message and R0.16 per outbound message. Usage is summarized monthly in ZAR and collected through a Paystack billing account. Meta may apply its own business messaging terms or charges separately.',
  },
  {
    q: 'Can a billing account cover multiple workspaces?',
    a: 'Yes. A billing account can cover several workspaces. Owners can create billing accounts, move workspaces between accounts they own, manage payment methods, and review monthly usage and outstanding balances.',
  },
  {
    q: 'How are payment cards handled?',
    a: 'Paystack processes card details. Konnector does not store the full card number or CVV; it stores a reusable Paystack authorization reference plus limited display details such as the card brand and last four digits. Adding a card starts a R1 verification charge and Konnector requests a refund after verification.',
  },
  {
    q: 'How does Konnector handle personal information under POPIA?',
    a: 'Bakayise Central manages your shared account identity. Your workspace business data, contacts, consent records, messages, templates, and activity are processed to provide Konnector. Workspace customers control the purposes for their customer records. See the Privacy Notice for data use, retention, security, and rights requests.',
  },
  {
    q: 'How can a recipient opt out or ask for their information?',
    a: 'Workspace owners must record and honor recipient choices, including opt-outs, and should respond to privacy requests about their contacts and message history. A data subject can contact the business that sent them the WhatsApp message; account holders can use Central profile settings or contact the Konnector service operator for account-related requests.',
  },
];

function HeroIllustration() {
  return (
    <svg viewBox="0 0 720 500" role="img" aria-label="Cartoon illustration of a business team managing WhatsApp conversations" className="h-full w-full">
      <defs>
        <linearGradient id="heroBg" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#12211d" /><stop offset="1" stopColor="#101827" /></linearGradient>
        <linearGradient id="chatGreen" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#c1f75b" /><stop offset="1" stopColor="#6bd88f" /></linearGradient>
      </defs>
      <rect width="720" height="500" rx="28" fill="url(#heroBg)" />
      <circle cx="585" cy="96" r="114" fill="#b8f34f" opacity=".08" /><circle cx="100" cy="430" r="150" fill="#49d4bb" opacity=".07" />
      <path d="M94 367c33-85 112-142 220-142s186 57 220 142" fill="none" stroke="#33443e" strokeWidth="20" strokeLinecap="round" />
      <rect x="207" y="104" width="344" height="246" rx="22" fill="#f8fafc" />
      <rect x="207" y="104" width="344" height="49" rx="22" fill="#e9f3e7" /><path d="M207 131h344v22H207z" fill="#e9f3e7" />
      <circle cx="238" cy="128" r="8" fill="#8bdc40" /><rect x="256" y="121" width="102" height="13" rx="6" fill="#334155" />
      <circle cx="514" cy="128" r="4" fill="#64748b" /><circle cx="529" cy="128" r="4" fill="#64748b" />
      <rect x="231" y="176" width="167" height="46" rx="16" fill="#edf1f5" /><rect x="249" y="190" width="112" height="7" rx="3.5" fill="#94a3b8" /><rect x="249" y="203" width="84" height="6" rx="3" fill="#cbd5e1" />
      <rect x="334" y="235" width="190" height="50" rx="16" fill="url(#chatGreen)" /><rect x="354" y="250" width="129" height="7" rx="3.5" fill="#244235" /><rect x="354" y="264" width="92" height="6" rx="3" fill="#41614a" />
      <rect x="231" y="298" width="138" height="30" rx="12" fill="#edf1f5" /><rect x="248" y="310" width="93" height="6" rx="3" fill="#94a3b8" />
      <rect x="80" y="258" width="116" height="116" rx="34" fill="#f3bd91" /><path d="M87 294c5-51 98-71 117-8-30-11-57-21-117 8Z" fill="#43342f" /><circle cx="119" cy="313" r="4" fill="#1f2937" /><circle cx="158" cy="313" r="4" fill="#1f2937" /><path d="M126 339c10 8 21 8 31 0" fill="none" stroke="#a54e46" strokeWidth="4" strokeLinecap="round" /><path d="M51 470c3-65 36-104 87-104s83 39 87 104" fill="#f6a947" /><path d="M52 470h173" stroke="#f6a947" strokeWidth="28" strokeLinecap="round" />
      <rect x="542" y="269" width="113" height="113" rx="34" fill="#a9d4e6" /><path d="M543 299c11-48 91-53 111 2-31-9-58-7-111-2Z" fill="#355062" /><circle cx="576" cy="317" r="4" fill="#1f2937" /><circle cx="615" cy="317" r="4" fill="#1f2937" /><path d="M583 342c9 7 19 7 28 0" fill="none" stroke="#8a4b4b" strokeWidth="4" strokeLinecap="round" /><path d="M517 470c4-62 39-99 82-99s79 37 83 99" fill="#5f83dd" />
      <path d="M130 214c-16-24-2-57 29-60 27-2 44 18 40 40-4 18-22 23-33 23h-25l-15 13 4-16Z" fill="#fff" /><circle cx="155" cy="196" r="4" fill="#8bcf48" /><circle cx="171" cy="196" r="4" fill="#8bcf48" /><circle cx="187" cy="196" r="4" fill="#8bcf48" />
      <circle cx="594" cy="189" r="26" fill="#b8f34f" /><path d="M581 189l9 9 18-20" fill="none" stroke="#1c352b" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function PrivacyIllustration() {
  return (
    <svg viewBox="0 0 560 420" role="img" aria-label="Cartoon shield protecting workspace messages and business data" className="h-full w-full">
      <defs><linearGradient id="privacyBg" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#edf9dc" /><stop offset="1" stopColor="#d5f1ec" /></linearGradient></defs>
      <rect width="560" height="420" rx="26" fill="url(#privacyBg)" />
      <circle cx="446" cy="90" r="65" fill="#b8f34f" opacity=".45" /><circle cx="89" cy="335" r="84" fill="#98d8c9" opacity=".5" />
      <rect x="67" y="118" width="127" height="94" rx="16" fill="#fff" stroke="#b9d4c8" strokeWidth="3" /><rect x="84" y="139" width="70" height="8" rx="4" fill="#91a9a0" /><rect x="84" y="157" width="95" height="7" rx="3.5" fill="#ccd8d3" /><rect x="84" y="176" width="53" height="7" rx="3.5" fill="#ccd8d3" />
      <path d="M272 68 385 111v78c0 82-48 133-113 169-65-36-113-87-113-169v-78l113-43Z" fill="#98df42" stroke="#355840" strokeWidth="9" strokeLinejoin="round" />
      <path d="M272 99 357 131v58c0 63-34 104-85 135-51-31-85-72-85-135v-58l85-32Z" fill="#f8fff1" />
      <rect x="235" y="182" width="74" height="67" rx="12" fill="#234438" /><path d="M250 182v-19c0-31 45-31 45 0v19" fill="none" stroke="#234438" strokeWidth="13" strokeLinecap="round" /><circle cx="272" cy="210" r="7" fill="#b8f34f" /><path d="M272 216v13" stroke="#b8f34f" strokeWidth="6" strokeLinecap="round" />
      <rect x="381" y="239" width="112" height="83" rx="16" fill="#fff" stroke="#b9d4c8" strokeWidth="3" /><path d="M397 260h79M397 278h59M397 296h45" stroke="#afc3bb" strokeWidth="7" strokeLinecap="round" />
      <path d="M169 294c-20-31-4-65 26-65 24 0 40 20 35 42-4 16-19 21-31 21h-17l-13 12 2-10Z" fill="#fff" /><circle cx="190" cy="274" r="4" fill="#84c542" /><circle cx="207" cy="274" r="4" fill="#84c542" /><circle cx="224" cy="274" r="4" fill="#84c542" />
      <path d="M84 97l12-20 12 20M96 77v-25" fill="none" stroke="#55876b" strokeWidth="5" strokeLinecap="round" /><path d="M485 119l10-10 10 10-10 10z" fill="#76cdd0" /><circle cx="436" cy="352" r="9" fill="#f5a947" />
    </svg>
  );
}

export function LandingPage({
  isAuthenticated,
  onGetStarted,
  onSignIn,
  onOpenDocsPreview,
  onOpenLegal,
}: LandingPageProps) {
  const { theme, toggleTheme } = useTheme();
  const [selectedLang, setSelectedLang] = useState<string>('cURL');
  const [copied, setCopied] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const copySnippet = () => {
    navigator.clipboard.writeText(CODE_SNIPPETS[selectedLang]);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="min-h-screen bg-stone-50 dark:bg-zinc-950 text-slate-900 dark:text-slate-100">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-stone-50/90 dark:bg-zinc-950/90 backdrop-blur border-b border-stone-200 dark:border-zinc-800">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <a href="#top" className="whitespace-nowrap shrink-0">
            <BrandMark />
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-400">
            <a href="#architecture" className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
              Platform
            </a>
            <a href="#integrations" className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
              Integrations
            </a>
            <a href="#developer-api" className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
              Developer API
            </a>
            <a href="#pricing" className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">Pricing</a>
            <a href="#faq" className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">FAQ</a>
            <a href="#security" className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
              Security
            </a>
            <button
              type="button"
              onClick={onSignIn}
              className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              {isAuthenticated ? 'Open Console' : 'Sign In'}
            </button>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={onGetStarted}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 transition-colors whitespace-nowrap shrink-0"
            >
              {isAuthenticated ? 'Dashboard' : 'Sign Up'}
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        {/* Hero Section */}
        <section className="max-w-7xl mx-auto px-6 pt-16 pb-20 grid lg:grid-cols-12 gap-12 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
            <div className="text-xs font-semibold text-emerald-700 dark:text-lime-400">
              WhatsApp Business Cloud API workspace
            </div>
            <h1 className="text-4xl sm:text-5xl lg:text-[3.5rem] font-bold tracking-tight leading-[1.08] text-balance text-slate-900 dark:text-slate-50">
              Manage WhatsApp messages in one workspace.
            </h1>
            <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
              Organize opted-in contacts, use Meta-approved message templates, and manage WhatsApp conversations with a workspace-scoped API.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={onGetStarted}
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 transition-colors whitespace-nowrap"
              >
                {isAuthenticated ? 'Go to Dashboard' : 'Sign Up'}
                <ArrowRight className="w-4 h-4" />
              </button>
              {!isAuthenticated && <button type="button" onClick={onSignIn} className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap">Sign In</button>}
              <button
                type="button"
                onClick={onOpenDocsPreview}
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium rounded-lg border border-amber-300 dark:border-amber-700/70 bg-amber-50/70 dark:bg-amber-950/30 text-slate-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-950/50 transition-colors whitespace-nowrap"
              >
                Developer Documentation
              </button>
            </div>
          </div>

          <div className="lg:col-span-6 flex">
            <div className="w-full min-h-[320px] overflow-hidden rounded-xl border border-stone-200 bg-[#12211d] dark:border-zinc-800"><HeroIllustration /></div>
          </div>
        </section>

        {/* Architecture Flow */}
        <section id="architecture" className="border-y border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 py-16">
          <div className="max-w-7xl mx-auto px-6 space-y-10">
            <div className="max-w-2xl space-y-2">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
                01. Decoupled adapter architecture
              </h2>
              <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400">
              Keep WhatsApp contacts, consent, approved templates, and conversations together in a workspace. Send messages from the inbox or your server-side application.
              </p>
            </div>

            <div className="grid md:grid-cols-2 gap-6">
              <div className="p-6 rounded-xl border border-lime-300/70 dark:border-lime-900/60 bg-lime-50/50 dark:bg-zinc-950 space-y-3">
                <div className="text-xs font-semibold text-emerald-700 dark:text-lime-400">
                  Outbound Request Pipeline
                </div>
                <p className="text-sm font-mono text-slate-700 dark:text-slate-300 leading-relaxed">
                  External Apps → Konnector REST API → API Key Auth &amp; Rate Limit → Workspace Resolution → Standardized Adapter → Direct Provider API
                </p>
              </div>
              <div className="p-6 rounded-xl border border-amber-300/70 dark:border-amber-900/60 bg-amber-50/50 dark:bg-zinc-950 space-y-3">
                <div className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                  Inbound Webhook Gateway
                </div>
                <p className="text-sm font-mono text-slate-700 dark:text-slate-300 leading-relaxed">
                  Meta Cloud Webhook → Signature Verification (HMAC-SHA256) → Deduplication &amp; Workspace Lookup → Inbox Persistence → Signed Client Forwarding
                </p>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6 pt-2">
              {[
                {
                  icon: Layers,
                  color: 'text-emerald-600 dark:text-lime-400',
                  title: 'Multi-tenant isolation',
                  desc: 'Business workspaces keep member access, contacts, conversations, and integrations separated.',
                },
                {
                  icon: MessageSquare,
                  color: 'text-amber-600 dark:text-amber-300',
                  title: 'WhatsApp Cloud API',
                  desc: 'Use approved templates, recipient consent records, and Meta’s 24-hour customer service window.',
                },
                {
                  icon: KeyRound,
                  color: 'text-orange-600 dark:text-orange-400',
                  title: 'Cryptographic API keys',
                  desc: 'Workspace-scoped keys are stored as SHA-256 hashes and shown once when created.',
                },
                {
                  icon: Webhook,
                  color: 'text-rose-600 dark:text-rose-400',
                  title: 'Reliable webhook relay',
                  desc: 'SSRF-guarded HTTPS delivery, HMAC request signing, exponential backoff retries, and logs.',
                },
              ].map((item) => (
                <div key={item.title} className="p-5 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 space-y-2.5">
                  <item.icon className={`w-5 h-5 ${item.color}`} />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{item.title}</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{item.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* WhatsApp Integration */}
        <section id="integrations" className="max-w-7xl mx-auto px-6 py-20 space-y-10">
          <div className="max-w-2xl space-y-2">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
              02. WhatsApp Business Cloud API
            </h2>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400">
              Manage approved templates, contact consent, and WhatsApp conversations together. Workspace connection setup is currently available only to authorized workspaces.
            </p>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            <div className="rounded-xl border border-lime-400/70 bg-white p-6 dark:border-lime-500/40 dark:bg-zinc-900">
              <div className="flex items-center gap-3"><MessageSquare className="h-5 w-5 text-emerald-700 dark:text-lime-400" /><h3 className="text-sm font-semibold">WhatsApp Business Cloud API</h3></div>
              <p className="mt-3 text-xs leading-5 text-slate-600 dark:text-slate-400">Messages, contacts, approved templates, and webhooks are organized within each workspace. Customer self-service setup and Meta Embedded Signup are not open yet.</p>
              <div className="mt-4 text-xs font-medium text-emerald-700 dark:text-lime-400">Available for authorized workspaces</div>
            </div>
            <div className="rounded-xl border border-stone-200 bg-white p-6 text-sm text-slate-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-slate-400">
              <h3 className="font-semibold text-slate-900 dark:text-slate-100">WhatsApp Cloud API is the current channel</h3>
              <p className="mt-3 text-xs leading-5">The customer console currently focuses on WhatsApp Cloud API.</p>
            </div>
          </div>
        </section>

        {/* Developer API Code Showcase */}
        <section id="developer-api" className="border-y border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 py-20">
          <div className="max-w-7xl mx-auto px-6 grid lg:grid-cols-12 gap-10 items-start">
            <div className="lg:col-span-5 space-y-4">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
                03. Workspace-scoped WhatsApp API
              </h2>
              <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
                Send WhatsApp messages from your server using a workspace API key. Contact consent, the 24-hour service window, approved templates, and Meta credentials are checked by Konnector.
              </p>
              <div className="space-y-2 text-xs text-slate-600 dark:text-slate-400 pt-2 font-mono">
                <div>GET /v1/health · API availability</div>
                <div>POST /v1/messages · Send a WhatsApp message</div>
                <div>API keys are restricted to one workspace</div>
                <div>Incoming messages appear in the workspace Messages view</div>
              </div>
            </div>

            <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-800 overflow-x-auto gap-4">
                <div className="flex items-center gap-1">
                  {Object.keys(CODE_SNIPPETS).map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => setSelectedLang(lang)}
                      className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        selectedLang === lang
                          ? 'bg-lime-400 text-slate-950'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {lang}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={copySnippet}
                  className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white whitespace-nowrap shrink-0"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-lime-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="p-5 text-xs font-mono leading-relaxed overflow-x-auto text-slate-200">
                <code>{CODE_SNIPPETS[selectedLang]}</code>
              </pre>
            </div>
          </div>
        </section>

        <section id="pricing" className="border-y border-slate-200 bg-lime-50/70 py-20 dark:border-slate-800 dark:bg-lime-300/[0.04]">
          <div className="mx-auto max-w-7xl px-6">
            <div className="mx-auto max-w-3xl text-center">
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-700 dark:text-lime-400">Straightforward usage billing</p>
              <h2 className="mt-2 text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">Simplified pricing</h2>
              <p className="mt-3 text-sm leading-6 text-slate-600 dark:text-slate-400">Pay as you go. Konnector meters messages monthly and collects payment through a Paystack billing account.</p>
            </div>
            <div className="mx-auto mt-9 grid max-w-3xl gap-4 sm:grid-cols-2">
              <article className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
                <p className="text-sm font-semibold text-slate-600 dark:text-slate-400">Inbound WhatsApp message</p>
                <p className="mt-2 text-4xl font-bold tracking-tight text-slate-950 dark:text-white">R0.08</p>
                <p className="mt-1 text-xs text-slate-500">per message</p>
              </article>
              <article className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
                <p className="text-sm font-semibold text-slate-600 dark:text-slate-400">Outbound WhatsApp message</p>
                <p className="mt-2 text-4xl font-bold tracking-tight text-slate-950 dark:text-white">R0.16</p>
                <p className="mt-1 text-xs text-slate-500">per message</p>
              </article>
            </div>
            <div className="mx-auto mt-5 max-w-3xl rounded-xl border border-slate-200 bg-white/80 p-4 text-xs leading-5 text-slate-600 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400">
              Rates are shown in South African rand and usage is summarized by billing account each month. Add a payment card to enable PAYG messaging; Paystack handles card entry and Konnector requests a R1 verification refund after the card is confirmed. Meta may apply separate fees and messaging policies.
            </div>
          </div>
        </section>

        {/* Security Overview */}
        <section id="security" className="max-w-7xl mx-auto px-6 py-20 grid lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-5">
            <div className="overflow-hidden rounded-xl border border-stone-200 bg-[#edf9dc] dark:border-zinc-800"><PrivacyIllustration /></div>
          </div>

          <div className="lg:col-span-7 space-y-6">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
              04. Security &amp; POPIA data protection by design
            </h2>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
              Every layer of Konnector enforces strict tenant boundaries, cryptographic credential isolation, and verifiable audit trails without relying on client-side trust.
            </p>
            <div className="grid sm:grid-cols-2 gap-4">
              {[
                {
                  title: 'AES-256-GCM Secret Vault',
                  accent: 'text-emerald-600 dark:text-lime-400',
                  body: 'Meta access tokens and app secrets stay encrypted on the backend and are never sent to browser clients.',
                },
                {
                  title: 'Hardened Firestore Rules',
                  accent: 'text-amber-600 dark:text-amber-300',
                  body: 'Workspace membership, RBAC roles, email verification, and PII isolation are enforced on every document read and write.',
                },
                {
                  title: 'HMAC & SSRF Guardrails',
                  accent: 'text-orange-600 dark:text-orange-400',
                  body: 'Incoming Meta webhooks verify X-Hub-Signature-256; outgoing client webhooks block private IPs and sign payloads.',
                },
                {
                  title: 'POPIA & Data Retention',
                  accent: 'text-rose-600 dark:text-rose-400',
                  body: 'Owners can request workspace deletion. Retention cleanup is configured separately and currently remains in dry-run mode until enabled by the service operator.',
                },
              ].map((s) => (
                <div key={s.title} className="p-4 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 space-y-1.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    <ShieldCheck className={`w-4 h-4 ${s.accent}`} />
                    {s.title}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{s.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 py-20">
          <div className="max-w-3xl mx-auto px-6 space-y-8">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
              Frequently asked questions
            </h2>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800">
              {FAQS.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={item.q} className="py-4">
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      className="w-full flex items-center justify-between gap-4 text-left text-sm font-semibold text-slate-900 dark:text-slate-100"
                    >
                      <span>{item.q}</span>
                      <ChevronDown className={`w-4 h-4 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                    </button>
                    {isOpen && (
                      <p className="mt-2.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                        {item.a}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="border-t border-slate-200 bg-white py-12 dark:border-slate-800 dark:bg-slate-900/50">
          <div className="mx-auto flex max-w-5xl flex-col gap-4 px-6 text-sm sm:flex-row sm:items-center sm:justify-between">
            <div><h2 className="font-semibold text-slate-900 dark:text-slate-100">Your data, payment and messaging choices</h2><p className="mt-1 text-xs leading-5 text-slate-600 dark:text-slate-400">Read how Konnector uses account and workspace information, handles PAYG billing, and supports POPIA rights requests.</p></div>
            <div className="flex shrink-0 gap-3"><button type="button" onClick={() => onOpenLegal('privacy')} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">Privacy Notice</button><button type="button" onClick={() => onOpenLegal('terms')} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">Terms &amp; Billing</button></div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 py-10 px-6">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-4">
            <BrandMark />
            <span>·</span>
            <span>WhatsApp messaging for your workspace.</span>
          </div>
          <div className="flex items-center gap-5">
            <button type="button" onClick={onOpenDocsPreview} className="hover:text-slate-900 dark:hover:text-slate-200">
              Documentation
            </button>
            <button type="button" onClick={() => onOpenLegal('privacy')} className="hover:text-slate-900 dark:hover:text-slate-200">
              Privacy Notice
            </button>
            <button type="button" onClick={() => onOpenLegal('terms')} className="hover:text-slate-900 dark:hover:text-slate-200">
              Terms &amp; Billing
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-slate-200"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              {theme === 'dark' ? 'Light' : 'Dark'}
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
