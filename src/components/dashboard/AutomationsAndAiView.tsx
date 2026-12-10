import React, { useState } from 'react';
import { Bot, Plus, ShieldAlert, Workflow } from 'lucide-react';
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
  const [actionType, setActionType] = useState<AutomationRule['actionType']>('auto_reply');

  const [agentName, setAgentName] = useState('');
  const [provider, setProvider] = useState<'gemini' | 'openai' | 'anthropic' | 'custom'>('gemini');
  const [model, setModel] = useState('gemini-2.5-flash');
  const [instructions, setInstructions] = useState('');
  const [policyAck, setPolicyAck] = useState(false);

  if (!activeWorkspace) return null;
  const canEditAuto = canManageIntegrationsAndKeys(activeRole);
  const canEditAi = canManageWorkspaceSettings(activeRole);

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !ruleName.trim()) return;
    const id = makeSafeId('auto');
    await setDoc(doc(db, 'workspaces', activeWorkspace.id, 'automations', id), {
      id,
      workspaceId: activeWorkspace.id,
      name: ruleName.trim(),
      trigger,
      actionType,
      enabled: false,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    setRuleName('');
    await refreshBundle();
  };

  const toggleRule = async (rule: AutomationRule) => {
    await updateDoc(doc(db, 'workspaces', activeWorkspace.id, 'automations', rule.id), {
      enabled: !rule.enabled,
      updatedAt: serverTimestamp(),
    });
    await refreshBundle();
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
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Automations (Phase 4 Architecture)
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Prepare deterministic message routing, booking confirmations, appointment reminders, and human escalation workflows. Rules default to disabled until enabled.
          </p>
        </div>

        {canEditAuto && (
          <form
            onSubmit={handleCreateRule}
            className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 grid sm:grid-cols-4 gap-3 items-end"
          >
            <div>
              <label className="block text-xs font-medium mb-1">Workflow Name</label>
              <input
                type="text"
                required
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                placeholder="After-hours auto reply"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Trigger Event</label>
              <select
                value={trigger}
                onChange={(e) => setTrigger(e.target.value as AutomationRule['trigger'])}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="message.received">message.received</option>
                <option value="booking.created">booking.created</option>
                <option value="order.updated">order.updated</option>
                <option value="appointment.reminder">appointment.reminder</option>
                <option value="lead.captured">lead.captured</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Action</label>
              <select
                value={actionType}
                onChange={(e) => setActionType(e.target.value as AutomationRule['actionType'])}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="auto_reply">Automated customer reply</option>
                <option value="route_agent">Route to agent</option>
                <option value="escalate_human">Escalate to human</option>
                <option value="webhook_call">External webhook call</option>
                <option value="ai_agent">Optional AI agent</option>
              </select>
            </div>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300"
            >
              <Plus className="w-4 h-4" /> Add Draft Rule
            </button>
          </form>
        )}

        <div className="grid md:grid-cols-2 gap-4">
          {bundle.automations.length === 0 ? (
            <div className="md:col-span-2 p-8 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500">
              No automation workflows configured yet. Core messaging operates independently without requiring automations.
            </div>
          ) : (
            bundle.automations.map((r) => (
              <div key={r.id} className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-2 text-sm font-semibold">
                    <Workflow className="w-4 h-4 text-emerald-700 dark:text-lime-400" />
                    {r.name}
                  </div>
                  <div className="text-xs font-mono text-slate-500">
                    {r.trigger} → {r.actionType}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!canEditAuto}
                  onClick={() => toggleRule(r)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg ${
                    r.enabled
                      ? 'bg-emerald-600 text-white'
                      : 'border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {r.enabled ? 'Enabled' : 'Disabled'}
                </button>
              </div>
            ))
          )}
        </div>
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
