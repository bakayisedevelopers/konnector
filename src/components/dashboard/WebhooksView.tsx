import React, { useState } from 'react';
import { Plus, RefreshCw, Send, ShieldCheck } from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { useApp } from '../../contexts/AppContext.tsx';
import { db } from '../../lib/firebase.ts';
import { logWorkspaceAudit, makeSafeId } from '../../lib/firestoreService.ts';
import { canManageIntegrationsAndKeys, WEBHOOK_EVENTS } from '../../shared/constants.ts';
import type { WebhookEventType } from '../../shared/types.ts';

export function WebhooksView() {
  const { activeWorkspace, activeRole, user, bundle, apiFetch, refreshBundle } = useApp();
  const [showCreate, setShowCreate] = useState(false);
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [selectedEvents, setSelectedEvents] = useState<WebhookEventType[]>([
    'message.received',
    'message.sent',
    'message.delivered',
  ]);
  const [signingSecretOnce, setSigningSecretOnce] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!activeWorkspace) return null;
  const canEdit = canManageIntegrationsAndKeys(activeRole);

  const toggleEvent = (evt: WebhookEventType) => {
    setSelectedEvents((prev) =>
      prev.includes(evt) ? prev.filter((e) => e !== evt) : [...prev, evt]
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || selectedEvents.length === 0) return;
    setSaving(true);
    setError(null);
    const webhookId = makeSafeId('wh');
    try {
      const res = await apiFetch<{ id: string; signingSecret: string; signingSecretHint: string }>(
        '/api/webhooks',
        {
          method: 'POST',
          body: JSON.stringify({
            workspaceId: activeWorkspace.id,
            webhookId,
            url: url.trim(),
            description: description.trim(),
            events: selectedEvents,
          }),
        }
      );

      await setDoc(doc(db, 'workspaces', activeWorkspace.id, 'webhooks', webhookId), {
        id: webhookId,
        workspaceId: activeWorkspace.id,
        url: url.trim(),
        description: description.trim(),
        events: selectedEvents,
        enabled: true,
        signingSecretHint: res.signingSecretHint,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await logWorkspaceAudit(activeWorkspace.id, 'webhook.created', 'webhook', `Registered HTTPS webhook ${url.trim()}`, webhookId);
      setSigningSecretOnce(res.signingSecret);
      setUrl('');
      setDescription('');
      setShowCreate(false);
      await refreshBundle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register webhook.');
    } finally {
      setSaving(false);
    }
  };

  const handleSendTest = async (webhookId: string) => {
    setError(null);
    setStatusMsg(null);
    try {
      const res = await apiFetch<{ deliveries: Array<{ status: string; httpStatus?: number; lastError?: string }> }>(
        `/api/webhooks/${webhookId}/test`,
        { method: 'POST' }
      );
      const first = res.deliveries?.[0];
      setStatusMsg(
        first
          ? `Test delivery status: ${first.status} (HTTP ${first.httpStatus || 0})${first.lastError ? ` — ${first.lastError}` : ''}`
          : 'Test event queued.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Test event failed.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Webhooks &amp; Event Gateway
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            HTTPS-only client webhooks with HMAC-SHA256 signing, SSRF protection, and exponential backoff retries.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 self-start"
          >
            <Plus className="w-4 h-4" />
            Add Endpoint
          </button>
        )}
      </div>

      {/* Incoming Meta Webhook Endpoint */}
      <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-lime-400">
            <ShieldCheck className="w-4 h-4" /> Incoming Meta Cloud API Webhook Gateway
          </div>
          <div className="font-mono text-xs text-slate-700 dark:text-slate-300">
            {window.location.origin}/api/webhooks/meta
          </div>
          <p className="text-xs text-slate-500">
            Supports GET hub.challenge verification, X-Hub-Signature-256 verification, duplicate event deduplication, and automatic workspace routing.
          </p>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="p-3 rounded-lg bg-lime-50 dark:bg-lime-950/40 border border-lime-300 dark:border-lime-800 text-xs text-emerald-800 dark:text-lime-300">
          {statusMsg}
        </div>
      )}
      {signingSecretOnce && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs space-y-1">
          <div className="font-semibold text-amber-900 dark:text-amber-200">
            Webhook HMAC Signing Secret (copy now — shown once)
          </div>
          <code className="block font-mono break-all text-amber-900 dark:text-amber-100">{signingSecretOnce}</code>
        </div>
      )}

      {showCreate && (
        <form
          onSubmit={handleCreate}
          className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4"
        >
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">HTTPS Endpoint URL</label>
              <input
                type="url"
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com/webhooks/konnector"
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Description</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="CRM order sync listener"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div>
            <div className="text-xs font-medium mb-2">Subscribed Events</div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {WEBHOOK_EVENTS.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => toggleEvent(ev.id)}
                  className={`p-2 text-left rounded-lg border text-xs ${
                    selectedEvents.includes(ev.id)
                      ? 'border-lime-500 bg-lime-50 dark:bg-lime-950/40 text-emerald-800 dark:text-lime-300'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <div className="font-mono font-medium">{ev.label}</div>
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300"
          >
            {saving ? 'Verifying URL & Saving...' : 'Register Webhook'}
          </button>
        </form>
      )}

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold">
          Registered Outgoing Endpoints ({bundle.webhooks.length})
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {bundle.webhooks.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No outgoing webhooks configured.
            </div>
          ) : (
            bundle.webhooks.map((wh) => (
              <div key={wh.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                    {wh.url}
                  </div>
                  <div className="text-xs text-slate-500">
                    {wh.events.join(' · ')} · Secret {wh.signingSecretHint || '••••••••'}
                  </div>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => handleSendTest(wh.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" /> Send Test Event
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {bundle.webhookDeliveries.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold flex items-center justify-between">
            <span>Recent Delivery Attempts</span>
            <RefreshCw className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {bundle.webhookDeliveries.map((d) => (
              <div key={d.id} className="px-5 py-3 flex items-center justify-between">
                <span className="font-mono">{d.event}</span>
                <span className="font-mono text-slate-500">
                  {d.status} · HTTP {d.httpStatus || 0} · {d.attempts} attempt(s)
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
