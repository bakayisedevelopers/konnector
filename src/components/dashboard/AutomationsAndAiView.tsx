import React, { useState } from 'react';
import { Bot, CheckCircle2, Clock3, Pencil, Plus, ShieldAlert, Workflow } from 'lucide-react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { useApp } from '../../contexts/AppContext.tsx';
import { db } from '../../lib/firebase.ts';
import { makeSafeId } from '../../lib/firestoreService.ts';
import { canManageIntegrationsAndKeys, canManageWorkspaceSettings } from '../../shared/constants.ts';
import type { AutomationRule } from '../../shared/types.ts';

export function AutomationsAndAiView({ section }: { section: 'automations' | 'ai-agents' }) {
  const { activeWorkspace, activeRole, user, bundle, runtimeConfig, refreshBundle } = useApp();
  const [ruleName, setRuleName] = useState('');
  const [trigger, setTrigger] = useState<AutomationRule['trigger']>('message.received');
  const [matchMode, setMatchMode] = useState<NonNullable<AutomationRule['matchMode']>>('any_text');
  const [matchText, setMatchText] = useState('');
  const [priority, setPriority] = useState(100);
  const [replyText, setReplyText] = useState('');
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState('');

  const [agentName, setAgentName] = useState('');
  const [provider, setProvider] = useState<'gemini' | 'openai' | 'anthropic' | 'custom'>('gemini');
  const [model, setModel] = useState('gemini-2.5-flash');
  const [instructions, setInstructions] = useState('');
  const [policyAck, setPolicyAck] = useState(false);

  if (!activeWorkspace) return null;
  const canEditAuto = canManageIntegrationsAndKeys(activeRole);
  const canEditAi = canManageWorkspaceSettings(activeRole);

  const clearRuleEditor = () => {
    setRuleName('');
    setTrigger('message.received');
    setMatchMode('any_text');
    setMatchText('');
    setPriority(100);
    setReplyText('');
    setEditingRuleId(null);
    setSaveError('');
  };

  const beginEditRule = (rule: AutomationRule) => {
    setRuleName(rule.name);
    setTrigger('message.received');
    setMatchMode(rule.matchMode || (rule.matchText ? 'contains' : 'any_text'));
    setMatchText(rule.matchText || '');
    setPriority(Number.isInteger(rule.priority) ? Number(rule.priority) : 100);
    setReplyText(rule.replyText || '');
    setEditingRuleId(rule.id);
    setSaveError('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const ruleIsReady = (rule: Pick<AutomationRule, 'trigger' | 'actionType' | 'matchMode' | 'matchText' | 'replyText'>) =>
    rule.trigger === 'message.received' && rule.actionType === 'auto_reply' &&
    Boolean(rule.replyText?.trim()) && rule.replyText!.trim().length <= 1000 &&
    (rule.matchMode === 'any_text' || Boolean(rule.matchText?.trim()));

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !ruleName.trim() || !replyText.trim()) return;
    const rule = {
      name: ruleName.trim(),
      trigger,
      actionType: 'auto_reply' as const,
      matchMode,
      ...(matchMode !== 'any_text' ? { matchText: matchText.trim() } : {}),
      priority,
      replyText: replyText.trim(),
    };
    if (!ruleIsReady(rule)) return;
    setSaveError('');
    try {
      if (editingRuleId) {
        await updateDoc(doc(db, 'workspaces', activeWorkspace.id, 'automations', editingRuleId), {
          ...rule,
          updatedAt: serverTimestamp(),
        });
      } else {
        const id = makeSafeId('auto');
        await setDoc(doc(db, 'workspaces', activeWorkspace.id, 'automations', id), {
          id,
          workspaceId: activeWorkspace.id,
          ...rule,
          enabled: false,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      clearRuleEditor();
      await refreshBundle();
    } catch {
      setSaveError('Could not save this automation. Check your workspace role and try again.');
    }
  };

  const toggleRule = async (rule: AutomationRule) => {
    if (!user || (!rule.enabled && !ruleIsReady(rule))) return;
    setSaveError('');
    try {
      await updateDoc(doc(db, 'workspaces', activeWorkspace.id, 'automations', rule.id), {
        enabled: !rule.enabled,
        updatedAt: serverTimestamp(),
      });
      await refreshBundle();
    } catch {
      setSaveError('Could not update this automation. Check your workspace role and try again.');
    }
  };

  const handleCreateAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !agentName.trim() || !policyAck) return;
    const id = makeSafeId('agent');
    await setDoc(doc(db, 'workspaces', activeWorkspace.id, 'ai_agents', id), {
      id,
      workspaceId: activeWorkspace.id,
      name: agentName.trim(),
      provider,
      model: model.trim(),
      systemInstructions: instructions.trim(),
      enabled: false, // Disabled by default until explicitly activated
      policyAcknowledged: true,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    setAgentName('');
    setInstructions('');
    await refreshBundle();
  };

  if (section === 'automations') {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">WhatsApp Reply Automations</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Create workspace-scoped rules that send a saved reply when a customer sends an incoming text message.</p>
        </div>

        <div className="rounded-xl border border-sky-200 bg-sky-50 p-4 text-xs leading-5 text-sky-900 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-100">
          Replies are sent only inside Meta’s active 24-hour customer service window. Konnector checks the contact, current workspace connection, billing status, internal test recipient allowlist, and opt-out status before sending. If several rules match, the lowest priority number wins; ties use the oldest rule. Each inbound WhatsApp message can trigger at most one rule.
        </div>

        {canEditAuto && <form onSubmit={handleCreateRule} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">{editingRuleId ? 'Edit reply automation' : 'Create reply automation'}</h2>
            {editingRuleId && <button type="button" onClick={clearRuleEditor} className="text-xs underline text-slate-500">Cancel edit</button>}
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Automation name</label>
              <input value={ruleName} onChange={(event) => setRuleName(event.target.value)} required minLength={2} maxLength={100} placeholder="Welcome reply" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">When an incoming message</label>
              <select value={matchMode} onChange={(event) => setMatchMode(event.target.value as NonNullable<AutomationRule['matchMode']>)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
                <option value="any_text">contains any text</option>
                <option value="contains">contains a phrase</option>
                <option value="exact">exactly matches a phrase</option>
                <option value="starts_with">starts with a phrase</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Priority (lower runs first)</label>
              <input type="number" min={0} max={1000} step={1} value={priority} onChange={(event) => setPriority(Math.min(1000, Math.max(0, Number(event.target.value) || 0)))} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
            </div>
          </div>
          {matchMode !== 'any_text' && <div>
            <label className="mb-1 block text-xs font-medium">Matching phrase</label>
            <input value={matchText} onChange={(event) => setMatchText(event.target.value)} required maxLength={100} placeholder="e.g. opening hours" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
          </div>}
          <div>
            <label className="mb-1 block text-xs font-medium">Send this reply</label>
            <textarea value={replyText} onChange={(event) => setReplyText(event.target.value)} required maxLength={1000} rows={4} placeholder="Hi! Thanks for contacting us. How can we help?" className="w-full resize-y rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
            <p className="mt-1 text-[11px] text-slate-500">Plain text reply, up to 1,000 characters. Automated template sends are not used by this rule.</p>
          </div>
          {saveError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-200">{saveError}</p>}
          <button type="submit" disabled={!ruleName.trim() || !replyText.trim() || (matchMode !== 'any_text' && !matchText.trim())} className="inline-flex items-center justify-center gap-2 rounded-lg bg-lime-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-lime-300 disabled:cursor-not-allowed disabled:opacity-50">
            {editingRuleId ? <Pencil className="h-4 w-4" /> : <Plus className="h-4 w-4" />}{editingRuleId ? 'Save changes' : 'Save as disabled rule'}
          </button>
        </form>}

        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3"><h2 className="text-sm font-semibold">Saved rules</h2><span className="text-[11px] text-slate-500">Stored in this workspace’s Firestore data</span></div>
          {bundle.automations.length === 0 ? <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500 dark:border-slate-700">No reply automations yet. Create a rule above; it will be saved disabled so you can review it before activation.</div> : <div className="grid gap-3 md:grid-cols-2">
            {bundle.automations.map((rule) => {
              const ready = ruleIsReady(rule);
              const runStatus = rule.lastRunStatus;
              return <article key={rule.id} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="flex items-center gap-2 text-sm font-semibold"><Workflow className="h-4 w-4 shrink-0 text-emerald-700 dark:text-lime-400" /><span className="truncate">{rule.name}</span></h3>
                    <p className="mt-1 text-[11px] text-slate-500">{rule.matchMode === 'any_text' || !rule.matchMode ? 'Any incoming text' : `${rule.matchMode.replace('_', ' ')} “${rule.matchText || ''}”`}</p>
                  </div>
                  <span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-semibold ${rule.enabled ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>{rule.enabled ? 'Active' : 'Disabled'}</span>
                </div>
                <p className="mt-3 whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-700 dark:bg-slate-950 dark:text-slate-300">{rule.replyText || 'This saved legacy rule needs a reply and matching condition before it can be enabled.'}</p>
                {runStatus && <p className="mt-3 flex items-center gap-1.5 text-[11px] text-slate-500"><Clock3 className="h-3.5 w-3.5" />Last run: {runStatus.replace('_', ' ')}{rule.lastRunSummary ? ` · ${rule.lastRunSummary}` : ''}</p>}
                <div className="mt-4 flex flex-wrap gap-2">
                  {canEditAuto && <button type="button" onClick={() => beginEditRule(rule)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"><Pencil className="h-3.5 w-3.5" />Edit</button>}
                  <button type="button" disabled={!canEditAuto || (!rule.enabled && !ready)} onClick={() => void toggleRule(rule)} className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${rule.enabled ? 'bg-emerald-700 text-white hover:bg-emerald-800' : 'border border-slate-300 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'}`}>
                    {rule.enabled ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Workflow className="h-3.5 w-3.5" />}{rule.enabled ? 'Disable' : ready ? 'Enable' : 'Complete setup to enable'}
                  </button>
                </div>
              </article>;
            })}
          </div>}
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          AI Agents (Optional · Disabled by Default)
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Extensible multi-provider AI agent registry supporting Gemini and external LLM providers. Messaging infrastructure does not depend on AI.
        </p>
      </div>

      <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-300">
        <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
        <div>
          Platform Feature Flag: <strong>{runtimeConfig.aiAgentsEnabled ? 'Enabled' : 'Disabled (Default)'}</strong>. Any conversational AI deployed over WhatsApp must comply with Meta’s WhatsApp Business AI policy restrictions and preserve explicit human agent escalation.
        </div>
      </div>

      {canEditAi && (
        <form
          onSubmit={handleCreateAgent}
          className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4"
        >
          <div className="grid sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Agent Name</label>
              <input
                type="text"
                required
                value={agentName}
                onChange={(e) => setAgentName(e.target.value)}
                placeholder="Order Triage Assistant"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Provider</label>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value as typeof provider)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="gemini">Google Gemini</option>
                <option value="openai">OpenAI</option>
                <option value="anthropic">Anthropic</option>
                <option value="custom">Custom Provider</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Model Identifier</label>
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">System Instructions &amp; Escalation Rules</label>
            <textarea
              rows={3}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="Answer order status inquiries using verified workspace tools only. Escalate billing disputes to a human agent."
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <input
              type="checkbox"
              checked={policyAck}
              onChange={(e) => setPolicyAck(e.target.checked)}
            />
            I confirm this agent complies with WhatsApp Business AI usage policies and includes human escalation.
          </label>

          <button
            type="submit"
            disabled={!policyAck}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 disabled:opacity-40"
          >
            Save Agent Draft (Disabled by Default)
          </button>
        </form>
      )}

      <div className="grid md:grid-cols-2 gap-4">
        {bundle.aiAgents.map((agent) => (
          <div key={agent.id} className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-sm font-semibold">
                <Bot className="w-4 h-4 text-fuchsia-600 dark:text-fuchsia-400" />
                {agent.name}
              </span>
              <span className="text-xs text-slate-500">{agent.enabled ? 'Active' : 'Disabled'}</span>
            </div>
            <div className="text-xs font-mono text-slate-500">
              {agent.provider} · {agent.model}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
