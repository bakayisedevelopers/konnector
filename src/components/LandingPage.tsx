import React, { useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  KeyRound,
  Layers,
  Lock,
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
    q: 'Does Konnector use Twilio or third-party WhatsApp BSPs?',
    a: 'Konnector uses Meta’s official WhatsApp Cloud API. Customer connection setup is currently restricted; authorized server administrators manage the WhatsApp credentials, which are not exposed to browser clients.',
  },
  {
    q: 'Can external applications integrate without using Firebase?',
    a: 'Yes. Server-side applications can use workspace-scoped Bearer API keys (kn_test_ or kn_live_) with the WhatsApp message endpoint. Keep API keys on a trusted server, not in browser or mobile app code.',
  },
  {
    q: 'Which channels are functional today versus planned?',
    a: 'Konnector currently focuses on WhatsApp Business Cloud API: contacts, approved message templates, and workspace messages. Other integrations are not available in the customer console yet.',
  },
  {
    q: 'How does Konnector protect sensitive Meta tokens and API keys?',
    a: 'WhatsApp access tokens and app secrets are encrypted with AES-256-GCM on the backend and are never returned to client browsers. API keys are hashed with SHA-256 and shown in plaintext only once upon creation.',
  },
  {
    q: 'How are customer WhatsApp connections enabled?',
    a: 'Customer connection setup and Embedded Signup are currently restricted. Workspace access is enabled by the Konnector team while Meta approval is pending.',
  },
];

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
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [vaultImgFailed, setVaultImgFailed] = useState(false);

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
            <a href="#security" className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
              Security
            </a>
            <button
              type="button"
              onClick={onSignIn}
              className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              {isAuthenticated ? 'Switch Account' : 'Sign in'}
            </button>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={onGetStarted}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 transition-colors whitespace-nowrap shrink-0"
            >
              {isAuthenticated ? 'Open Console' : 'Get Started'}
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
            <div className="flex flex-wrap items-center gap-4 pt-2">
              <button
                type="button"
                onClick={onGetStarted}
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 transition-colors whitespace-nowrap"
              >
                {isAuthenticated ? 'Go to Dashboard' : 'Start Building'}
                <ArrowRight className="w-4 h-4" />
              </button>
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
            <div className="w-full rounded-xl overflow-hidden border border-stone-200 dark:border-zinc-800 bg-zinc-900 flex items-center justify-center min-h-[320px]">
              {!heroImgFailed ? (
                <img
                  src="/src/assets/images/konnector_topology_hero_1796930989665.jpg"
                  alt="Konnector interconnected message routing topology"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="p-8 text-center space-y-2 text-slate-300">
                  <Layers className="w-10 h-10 mx-auto text-lime-400" />
                  <p className="text-sm font-medium">Konnector Multi-Tenant Adapter Pipeline</p>
                </div>
              )}
            </div>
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
                Connect a workspace to WhatsApp Cloud API, keep contacts and message history together, and send approved messages through a server-side integration.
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
                  desc: 'Strict workspace separation across Firestore rules, API keys, contacts, and credentials.',
                },
                {
                  icon: MessageSquare,
                  color: 'text-amber-600 dark:text-amber-300',
                  title: 'WhatsApp Cloud API',
                  desc: 'Manage the WhatsApp connection and approved message workflows for a workspace.',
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
              Konnector currently provides WhatsApp Cloud API connection status, approved template management, contacts, and message history. Customer connection setup remains restricted.
            </p>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            <div className="rounded-xl border border-lime-400/70 bg-white p-6 dark:border-lime-500/40 dark:bg-zinc-900">
              <div className="flex items-center gap-3"><MessageSquare className="h-5 w-5 text-emerald-700 dark:text-lime-400" /><h3 className="text-sm font-semibold">WhatsApp Business Cloud API</h3></div>
              <p className="mt-3 text-xs leading-5 text-slate-600 dark:text-slate-400">Messages, contacts, approved templates, and webhooks are organized within each workspace. External connection onboarding is not open yet.</p>
              <div className="mt-4 text-xs font-medium text-emerald-700 dark:text-lime-400">Available for authorized workspaces</div>
            </div>
            <div className="rounded-xl border border-stone-200 bg-white p-6 text-sm text-slate-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-slate-400">
              <h3 className="font-semibold text-slate-900 dark:text-slate-100">More integrations will be added later</h3>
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

        {/* Security Overview */}
        <section id="security" className="max-w-7xl mx-auto px-6 py-20 grid lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-5">
            <div className="rounded-xl overflow-hidden border border-stone-200 dark:border-zinc-800 bg-stone-100 dark:bg-zinc-900">
              {!vaultImgFailed ? (
                <img
                  src="/src/assets/images/konnector_security_vault_1796930988799.jpg"
                  alt="Konnector cryptographic vault and relay architecture"
                  referrerPolicy="no-referrer"
                  onError={() => setVaultImgFailed(true)}
                  className="w-full h-auto object-cover"
                />
              ) : (
                <div className="p-12 text-center text-slate-500">
                  <Lock className="w-10 h-10 mx-auto mb-2 text-amber-500" />
                  <p className="text-sm font-medium">Server-side credential isolation</p>
                </div>
              )}
            </div>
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
                  body: 'Configurable retention days, channel disconnection, workspace deletion, export tools, and Meta data deletion callbacks.',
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
              Privacy Policy (Draft)
            </button>
            <button type="button" onClick={() => onOpenLegal('terms')} className="hover:text-slate-900 dark:hover:text-slate-200">
              Terms of Service (Draft)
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
