import React, { useState } from 'react';
import { Check, Copy, KeyRound, Plus, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { useApp } from '../../contexts/AppContext.tsx';
import { db } from '../../lib/firebase.ts';
import { logWorkspaceAudit, makeSafeId } from '../../lib/firestoreService.ts';
import { API_KEY_SCOPES, canManageIntegrationsAndKeys } from '../../shared/constants.ts';

export function ApiKeysView() {
  const { activeWorkspace, activeRole, user, bundle, runtimeConfig, apiFetch, refreshBundle } = useApp();
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [environment, setEnvironment] = useState<'test' | 'production'>('test');
  const [selectedScopes, setSelectedScopes] = useState<string[]>([
    'integrations:read',
    'messages:write',
    'messages:read',
    'conversations:read',
    'usage:read',
  ]);
  const [expiresAt, setExpiresAt] = useState('');
  const [ipAllowlist, setIpAllowlist] = useState('');
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [codeLang, setCodeLang] = useState<'JavaScript' | 'Node.js' | 'Firebase Functions' | 'Python' | 'PHP' | 'cURL'>('cURL');
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  if (!activeWorkspace) return null;
  const canEdit = canManageIntegrationsAndKeys(activeRole);

  const toggleScope = (scope: string) => {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || selectedScopes.length === 0) return;
    setCreating(true);
    setError(null);
    const keyId = makeSafeId('key');
    const parsedIps = ipAllowlist
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      const res = await apiFetch<{ id: string; keyPrefix: string; fullKey: string }>('/api/api-keys', {
        method: 'POST',
        body: JSON.stringify({
          workspaceId: activeWorkspace.id,
          keyId,
          name: name.trim(),
          environment,
          scopes: selectedScopes,
          ipAllowlist: parsedIps,
          ...(expiresAt ? { expiresAt: new Date(expiresAt).toISOString() } : {}),
        }),
      });

      await setDoc(doc(db, 'workspaces', activeWorkspace.id, 'api_keys', keyId), {
        id: keyId,
        workspaceId: activeWorkspace.id,
        name: name.trim(),
        environment,
        keyPrefix: res.keyPrefix,
        scopes: selectedScopes,
        ipAllowlist: parsedIps,
        status: 'active',
        ...(expiresAt ? { expiresAt: new Date(expiresAt).toISOString() } : {}),
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await logWorkspaceAudit(activeWorkspace.id, 'api_key.created', 'api_key', `Created ${environment} API key "${name.trim()}"`, keyId);
      setRevealedKey(res.fullKey);
      setName('');
      setShowCreate(false);
      await refreshBundle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create API key.');
    } finally {
      setCreating(false);
    }
  };

  const handleRotate = async (keyId: string, keyName: string) => {
    setError(null);
    try {
      const res = await apiFetch<{ id: string; keyPrefix: string; fullKey: string }>(
        `/api/api-keys/${keyId}/rotate`,
        { method: 'POST' }
      );
      await updateDoc(doc(db, 'workspaces', activeWorkspace.id, 'api_keys', keyId), {
        status: 'active',
        updatedAt: serverTimestamp(),
      });
      await logWorkspaceAudit(activeWorkspace.id, 'api_key.rotated', 'api_key', `Rotated API key "${keyName}"`, keyId);
      setRevealedKey(res.fullKey);
      await refreshBundle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to rotate key.');
    }
  };

  const handleRevoke = async (keyId: string, keyName: string) => {
    setError(null);
    try {
      await apiFetch(`/api/api-keys/${keyId}`, { method: 'DELETE' });
      await updateDoc(doc(db, 'workspaces', activeWorkspace.id, 'api_keys', keyId), {
        status: 'revoked',
        updatedAt: serverTimestamp(),
      });
      await logWorkspaceAudit(activeWorkspace.id, 'api_key.revoked', 'api_key', `Revoked API key "${keyName}"`, keyId);
      await refreshBundle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to revoke key.');
    }
  };

  const baseUrl = runtimeConfig.apiBaseUrl;
  const exampleKey = revealedKey || 'kn_test_YOUR_API_KEY';
  const examples: Record<typeof codeLang, string> = {
    cURL: `curl -X POST ${baseUrl}/messages \\\n  -H "Authorization: Bearer ${exampleKey}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"channel":"whatsapp","integrationId":"int_wa_...","to":"+27821234567","type":"text","content":{"text":"Your reservation has been confirmed."}}'`,
    JavaScript: `fetch("${baseUrl}/messages", {\n  method: "POST",\n  headers: { Authorization: "Bearer ${exampleKey}", "Content-Type": "application/json" },\n  body: JSON.stringify({ channel: "whatsapp", integrationId: "int_wa_...", to: "+27821234567", type: "text", content: { text: "Your reservation has been confirmed." } })\n});`,
    'Node.js': `const res = await fetch("${baseUrl}/messages", {\n  method: "POST",\n  headers: { Authorization: \`Bearer \${process.env.KONNECTOR_API_KEY}\`, "Content-Type": "application/json" },\n  body: JSON.stringify({ channel: "whatsapp", integrationId: "int_wa_...", to: "+27821234567", type: "text", content: { text: "Your reservation has been confirmed." } })\n});`,
    'Firebase Functions': `import { onRequest } from "firebase-functions/v2/https";\nexport const notify = onRequest(async (_req, res) => {\n  const r = await fetch("${baseUrl}/messages", { method: "POST", headers: { Authorization: \`Bearer \${process.env.KONNECTOR_API_KEY}\`, "Content-Type": "application/json" }, body: JSON.stringify({ channel: "whatsapp", integrationId: "int_wa_...", to: "+27821234567", type: "text", content: { text: "Confirmed" } }) });\n  res.json(await r.json());\n});`,
    Python: `import requests\nrequests.post("${baseUrl}/messages", headers={"Authorization": "Bearer ${exampleKey}"}, json={"channel": "whatsapp", "integrationId": "int_wa_...", "to": "+27821234567", "type": "text", "content": {"text": "Your reservation has been confirmed."}})`,
    PHP: `<?php\n$ch = curl_init("${baseUrl}/messages");\ncurl_setopt($ch, CURLOPT_HTTPHEADER, ["Authorization: Bearer ${exampleKey}", "Content-Type: application/json"]);\ncurl_setopt($ch, CURLOPT_POSTFIELDS, json_encode(["channel"=>"whatsapp","integrationId"=>"int_wa_...","to"=>"+27821234567","type"=>"text","content"=>["text"=>"Confirmed"]]));\ncurl_exec($ch);`,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            API Keys
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Workspace-scoped Bearer tokens hashed with SHA-256 on the server. Full keys are displayed only once upon creation.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 self-start"
          >
            <Plus className="w-4 h-4" />
            Create API Key
          </button>
        )}
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {revealedKey && (
        <div className="p-5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 space-y-3">
          <div className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              <strong>Save this API key now.</strong> It is stored as an irreversible SHA-256 hash and cannot be retrieved again after you leave this view.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 p-2.5 rounded-lg bg-white dark:bg-slate-950 border border-amber-200 dark:border-amber-800 font-mono text-xs break-all">
              {revealedKey}
            </code>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(revealedKey);
                setCopiedKey(true);
                setTimeout(() => setCopiedKey(false), 1800);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-amber-600 text-white"
            >
              {copiedKey ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedKey ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      )}

      {showCreate && (
        <form
          onSubmit={handleCreate}
          className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4"
        >
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Key Name</label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Booking Backend"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Environment</label>
              <select
                value={environment}
                onChange={(e) => setEnvironment(e.target.value as 'test' | 'production')}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="test">Test (kn_test_)</option>
                <option value="production">Production (kn_live_)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Expiration Date (optional)</label>
              <input
                type="date"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">IP Allowlist (comma-separated)</label>
              <input
                type="text"
                value={ipAllowlist}
                onChange={(e) => setIpAllowlist(e.target.value)}
                placeholder="Optional e.g. 203.0.113.10"
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div>
            <div className="text-xs font-medium mb-2">Permission Scopes</div>
            <div className="flex flex-wrap gap-2">
              {API_KEY_SCOPES.map((sc) => (
                <button
                  key={sc}
                  type="button"
                  onClick={() => toggleScope(sc)}
                  className={`px-2.5 py-1 text-xs font-mono rounded-md border ${
                    selectedScopes.includes(sc)
                      ? 'bg-lime-400 text-slate-950 border-lime-500 font-semibold'
                      : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {sc}
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={creating || selectedScopes.length === 0}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300"
          >
            {creating ? 'Generating...' : 'Generate Key'}
          </button>
        </form>
      )}

      {/* Existing Keys Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-3 px-4 font-medium">Name</th>
                <th className="py-3 px-4 font-medium">Prefix</th>
                <th className="py-3 px-4 font-medium">Environment</th>
                <th className="py-3 px-4 font-medium">Scopes</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {bundle.apiKeys.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    No API keys created in this workspace yet.
                  </td>
                </tr>
              ) : (
                bundle.apiKeys.map((k) => (
                  <tr key={k.id}>
                    <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">{k.name}</td>
                    <td className="py-3 px-4 font-mono">{k.keyPrefix}••••</td>
                    <td className="py-3 px-4">{k.environment}</td>
                    <td className="py-3 px-4 font-mono text-[11px]">{k.scopes.length} scopes</td>
                    <td className="py-3 px-4">
                      <span
                        className={
                          k.status === 'active'
                            ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                            : 'text-red-600 dark:text-red-400 font-medium'
                        }
                      >
                        {k.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right space-x-3">
                      {canEdit && k.status === 'active' && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleRotate(k.id, k.name)}
                            className="inline-flex items-center gap-1 text-emerald-700 dark:text-lime-400 hover:underline"
                          >
                            <RefreshCw className="w-3 h-3" /> Rotate
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRevoke(k.id, k.name)}
                            className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 hover:underline"
                          >
                            <Trash2 className="w-3 h-3" /> Revoke
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Multi-language Quickstart Snippets */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between gap-4 overflow-x-auto">
          <div className="flex items-center gap-1">
            {(['cURL', 'JavaScript', 'Node.js', 'Firebase Functions', 'Python', 'PHP'] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => setCodeLang(lang)}
                className={`px-2.5 py-1 text-xs font-semibold rounded whitespace-nowrap ${
                  codeLang === lang ? 'bg-lime-400 text-slate-950' : 'text-slate-400 hover:text-white font-medium'
                }`}
              >
                {lang}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => navigator.clipboard.writeText(examples[codeLang])}
            className="text-xs text-slate-400 hover:text-white inline-flex items-center gap-1 shrink-0"
          >
            <KeyRound className="w-3.5 h-3.5" /> Copy Example
          </button>
        </div>
        <pre className="p-4 text-xs font-mono overflow-x-auto leading-relaxed text-slate-200">
          <code>{examples[codeLang]}</code>
        </pre>
      </div>
    </div>
  );
}
