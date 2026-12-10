import React, { useState } from 'react';
import { BookOpen, CheckSquare, Play, ShieldCheck, Square } from 'lucide-react';
import { useApp } from '../../contexts/AppContext.tsx';

const DOC_SECTIONS = [
  { id: 'getting-started', title: 'Getting Started' },
  { id: 'authentication', title: 'Authentication & API Keys' },
  { id: 'whatsapp', title: 'Connecting WhatsApp' },
  { id: 'messages', title: 'Sending Messages' },
  { id: 'webhooks', title: 'Webhook Events & Signatures' },
  { id: 'templates', title: 'Message Templates & 24h Window' },
  { id: 'errors', title: 'Error Codes & Rate Limits' },
  { id: 'sdks', title: 'JS, Python & Firebase Examples' },
  { id: 'meta-review', title: 'Meta App Review Readiness' },
  { id: 'playground', title: 'Interactive API Playground' },
] as const;

export function DeveloperDocsView({ standalone = false, onBack }: { standalone?: boolean; onBack?: () => void }) {
  const { activeWorkspace, bundle, runtimeConfig } = useApp();
  const [activeSection, setActiveSection] = useState<(typeof DOC_SECTIONS)[number]['id']>('getting-started');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [endpoint, setEndpoint] = useState<'/v1/health' | '/v1/integrations' | '/v1/messages' | '/v1/conversations' | '/v1/usage'>('/v1/health');
  const [bodyInput, setBodyInput] = useState(
    JSON.stringify(
      {
        channel: 'whatsapp',
        integrationId: bundle?.integrations?.[0]?.id || 'int_wa_primary',
        to: '+27821234567',
        type: 'text',
        content: { text: 'Your reservation has been confirmed.' },
      },
      null,
      2
    )
  );
  const [pgStatus, setPgStatus] = useState<number | null>(null);
  const [pgResponse, setPgResponse] = useState<string>('');
  const [running, setRunning] = useState(false);

  const [reviewChecks, setReviewChecks] = useState<Record<string, boolean>>({
    businessVerification: false,
    testWorkspace: Boolean(activeWorkspace?.isReviewWorkspace),
    whatsappConnect: Boolean(bundle?.integrations?.some((i) => i.provider === 'whatsapp' && i.status === 'connected')),
    sendAndReceive: Boolean(bundle?.conversations?.length > 0),
    dataDeletionUrl: true,
    embeddedSignupFlag: false,
  });

  const runPlayground = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setPgStatus(null);
    setPgResponse('');
    try {
      const isPost = endpoint === '/v1/messages';
      const headers: Record<string, string> = {};
      if (apiKeyInput.trim()) {
        headers.Authorization = `Bearer ${apiKeyInput.trim()}`;
      }
      if (isPost) {
        headers['Content-Type'] = 'application/json';
      }
      const res = await fetch(endpoint, {
        method: isPost ? 'POST' : 'GET',
        headers,
        ...(isPost ? { body: bodyInput } : {}),
      });
      setPgStatus(res.status);
      const data = await res.json();
      setPgResponse(JSON.stringify(data, null, 2));
    } catch (err) {
      setPgResponse(err instanceof Error ? err.message : 'Playground request failed.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className={standalone ? 'min-h-screen bg-slate-50 dark:bg-slate-950 p-6 sm:p-10' : 'space-y-6'}>
      <div className={standalone ? 'max-w-6xl mx-auto space-y-6' : 'space-y-6'}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
              Developer Documentation &amp; API Reference
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Configurable API Base URL: <span className="font-mono">{runtimeConfig.apiBaseUrl}</span> · OpenAPI 3.1 available at{' '}
              <a href="/api/openapi.json" target="_blank" rel="noreferrer" className="text-emerald-700 dark:text-lime-400 underline font-mono">
                /api/openapi.json
              </a>
            </p>
          </div>
          {standalone && onBack && (
            <button
              type="button"
              onClick={onBack}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
            >
              Back
            </button>
          )}
        </div>

        <div className="grid lg:grid-cols-12 gap-6">
          <nav className="lg:col-span-3 space-y-1">
            {DOC_SECTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setActiveSection(s.id)}
                className={`w-full text-left px-3 py-2 text-xs rounded-lg transition-colors ${
                  activeSection === s.id
                    ? 'bg-lime-400 text-slate-950 font-semibold'
                    : 'font-medium text-slate-600 dark:text-slate-400 hover:bg-amber-50 dark:hover:bg-slate-800'
                }`}
              >
                {s.title}
              </button>
            ))}
          </nav>

          <div className="lg:col-span-9 p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-5 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
            {activeSection === 'getting-started' && (
              <div className="space-y-3">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-lime-400">
                  <BookOpen className="w-4 h-4" /> Getting Started
                </div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  Integrate any application in four steps
                </h2>
                <ol className="list-decimal pl-5 space-y-2 text-xs sm:text-sm">
                  <li>Create a business workspace in Konnector and choose your environment mode (development, test, or production).</li>
                  <li>Connect WhatsApp Cloud API via Manual Credentials (WABA ID, Phone Number ID, Meta System User Token, App Secret) or Test Sandbox mode.</li>
                  <li>Generate a scoped API key (`kn_test_...` or `kn_live_...`) under API Keys.</li>
                  <li>Send provider-independent requests to <code className="font-mono">{runtimeConfig.apiBaseUrl}/messages</code> without embedding Firebase or Meta credentials in your client apps.</li>
                </ol>
              </div>
            )}

            {activeSection === 'authentication' && (
              <div className="space-y-3">
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">Authentication &amp; API Key Security</h2>
                <p className="text-xs sm:text-sm">
                  External applications authenticate using <code className="font-mono">Authorization: Bearer kn_test_...</code> or <code className="font-mono">kn_live_...</code>. Konnector hashes every key with SHA-256 and restricts access strictly to the single workspace the key was issued for.
                </p>
                <pre className="p-4 rounded-lg bg-slate-950 text-slate-200 font-mono text-xs overflow-x-auto">
{`Authorization: Bearer kn_live_xxxxxxxxxxxxxxxxxxxxxxxx
Idempotency-Key: unique-request-uuid-001`}
                </pre>
              </div>
            )}

            {activeSection === 'whatsapp' && (
              <div className="space-y-3">
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">Connecting WhatsApp Cloud API</h2>
                <p className="text-xs sm:text-sm">
                  Konnector communicates directly with Meta Graph API (<code className="font-mono">{runtimeConfig.metaGraphApiVersion}</code>) without intermediary providers.
                </p>
                <ul className="list-disc pl-5 space-y-1.5 text-xs sm:text-sm">
                  <li><strong>Method A (Manual):</strong> Supply your own Meta App ID, WABA ID, Phone Number ID, System User Access Token, and App Secret. Secrets are encrypted with AES-256-GCM on the server.</li>
                  <li><strong>Method B (Embedded Signup):</strong> Controlled by platform feature flag until Meta Business Verification and Tech Provider App Review are completed.</li>
                </ul>
              </div>
            )}

            {activeSection === 'messages' && (
              <div className="space-y-3">
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">POST /v1/messages</h2>
                <pre className="p-4 rounded-lg bg-slate-950 text-slate-200 font-mono text-xs overflow-x-auto">
{`{
  "channel": "whatsapp",
  "integrationId": "int_wa_123",
  "to": "+27821234567",
  "type": "text",
  "content": {
    "text": "Your reservation has been confirmed."
  }
}`}
                </pre>
              </div>
            )}

            {activeSection === 'webhooks' && (
              <div className="space-y-3">
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">Receiving Webhook Events</h2>
                <p className="text-xs sm:text-sm">
                  Every outgoing client webhook request includes <code className="font-mono">X-Konnector-Signature: t=timestamp,v1=hmac_sha256_hex</code>. Verify the HMAC digest against your endpoint’s signing secret before processing events.
                </p>
                <pre className="p-4 rounded-lg bg-slate-950 text-slate-200 font-mono text-xs overflow-x-auto">
{`const [tPart, v1Part] = req.headers['x-konnector-signature'].split(',');
const timestamp = tPart.split('=')[1];
const expected = crypto.createHmac('sha256', signingSecret)
  .update(\`\${timestamp}.\${rawBody}\`).digest('hex');`}
                </pre>
              </div>
            )}

            {activeSection === 'templates' && (
              <div className="space-y-3">
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">24-Hour Customer Service Window &amp; Templates</h2>
                <p className="text-xs sm:text-sm">
                  WhatsApp permits free-form replies only within 24 hours of a customer’s last inbound message. Outside that window, Konnector enforces <code className="font-mono">WINDOW_EXPIRED_TEMPLATE_REQUIRED</code> (HTTP 422) and requires an approved <code className="font-mono">type: "template"</code> message.
                </p>
              </div>
            )}

            {activeSection === 'errors' && (
              <div className="space-y-3">
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">Error Codes &amp; Rate Limits</h2>
                <p className="text-xs sm:text-sm">
                  Default API rate limit is 60 requests/minute per API key with <code className="font-mono">X-RateLimit-Limit</code>, <code className="font-mono">X-RateLimit-Remaining</code>, and <code className="font-mono">X-Request-Id</code> headers.
                </p>
                <div className="font-mono text-xs space-y-1 bg-slate-50 dark:bg-slate-950 p-4 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div>401 MISSING_API_KEY / INVALID_OR_REVOKED_API_KEY</div>
                  <div>403 INSUFFICIENT_SCOPE / IP_NOT_ALLOWED / WORKSPACE_SUSPENDED</div>
                  <div>422 WINDOW_EXPIRED_TEMPLATE_REQUIRED / CONTACT_OPTED_OUT / SSRF_BLOCKED</div>
                  <div>429 RATE_LIMIT_EXCEEDED</div>
                </div>
              </div>
            )}

            {activeSection === 'sdks' && (
              <div className="space-y-3">
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">SDK &amp; Firebase Functions Integration</h2>
                <p className="text-xs sm:text-sm">
                  Store your Konnector API key in environment variables or Secret Manager (<code className="font-mono">KONNECTOR_API_KEY</code>) and invoke <code className="font-mono">POST /v1/messages</code> from any backend runtime.
                </p>
              </div>
            )}

            {activeSection === 'meta-review' && (
              <div className="space-y-4">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
                  <ShieldCheck className="w-4 h-4" /> Meta App Review Readiness
                </div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  Permissions &amp; Reviewer Verification Checklist
                </h2>
                <p className="text-xs text-slate-500">
                  Note: Konnector does not claim Meta App Review approval until granted by Meta. Use a dedicated Test Workspace to demonstrate all required screencast steps.
                </p>

                <div className="space-y-2 text-xs">
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <strong>whatsapp_business_messaging:</strong> Used exclusively to dispatch authorized outbound messages/templates and ingest inbound customer messages &amp; delivery receipts inside the workspace Unified Inbox.
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <strong>whatsapp_business_management:</strong> Used to discover connected WhatsApp Business Accounts, verify Phone Number IDs, manage message templates, and subscribe workspace webhooks.
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono">
                    Data Deletion Callback URL: {window.location.origin}/api/webhooks/data-deletion
                  </div>
                </div>

                <div className="space-y-2 pt-2">
                  {[
                    { key: 'businessVerification', label: 'Meta Business Verification completed in Meta Business Suite' },
                    { key: 'testWorkspace', label: 'Dedicated Meta App Review test workspace configured' },
                    { key: 'whatsappConnect', label: 'Eligible WhatsApp test number connected and validated' },
                    { key: 'sendAndReceive', label: 'Real outbound & inbound message flow verified in Unified Inbox' },
                    { key: 'dataDeletionUrl', label: 'Data Deletion Callback endpoint & POPIA controls active' },
                    { key: 'embeddedSignupFlag', label: 'Embedded Signup feature flag enabled after Tech Provider approval' },
                  ].map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setReviewChecks((prev) => ({ ...prev, [item.key]: !prev[item.key] }))}
                      className="w-full flex items-center gap-2.5 text-left text-xs p-2 rounded hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      {reviewChecks[item.key] ? (
                        <CheckSquare className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : (
                        <Square className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activeSection === 'playground' && (
              <div className="space-y-4">
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  Interactive API Playground
                </h2>
                <p className="text-xs text-slate-500">
                  Test live REST API endpoints directly against your workspace using a workspace API key (`kn_test_...`).
                </p>

                <form onSubmit={runPlayground} className="space-y-3">
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1">Endpoint</label>
                      <select
                        value={endpoint}
                        onChange={(e) => setEndpoint(e.target.value as typeof endpoint)}
                        className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="/v1/health">GET /v1/health</option>
                        <option value="/v1/integrations">GET /v1/integrations</option>
                        <option value="/v1/messages">POST /v1/messages</option>
                        <option value="/v1/conversations">GET /v1/conversations</option>
                        <option value="/v1/usage">GET /v1/usage</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Bearer API Key</label>
                      <input
                        type="password"
                        value={apiKeyInput}
                        onChange={(e) => setApiKeyInput(e.target.value)}
                        placeholder="kn_test_..."
                        className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                  </div>

                  {endpoint === '/v1/messages' && (
                    <div>
                      <label className="block text-xs font-medium mb-1">JSON Request Body</label>
                      <textarea
                        rows={7}
                        value={bodyInput}
                        onChange={(e) => setBodyInput(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-950 text-slate-100"
                      />
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={running}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {running ? 'Sending...' : 'Execute Request'}
                  </button>
                </form>

                {pgStatus !== null && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-mono font-semibold">Response Status: HTTP {pgStatus}</div>
                    <pre className="p-4 rounded-lg bg-slate-950 text-slate-200 font-mono text-xs overflow-x-auto max-h-64">
                      {pgResponse}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
