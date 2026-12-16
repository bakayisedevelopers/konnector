import React from 'react';
import { ArrowUpRight, FileText, KeyRound, MessageSquare, Users } from 'lucide-react';
import { useApp } from '../../contexts/AppContext.tsx';
import { isVerifiedInternalMetaIntegration, selectWorkspaceWhatsAppIntegration } from '../../lib/internalMetaWorkspace.ts';

interface OverviewViewProps { onNavigate: (tab: string) => void }

export function OverviewView({ onNavigate }: OverviewViewProps) {
  const { activeWorkspace, bundle, loadingBundle } = useApp();
  if (!activeWorkspace) return null;
  const integration = selectWorkspaceWhatsAppIntegration(activeWorkspace, bundle.integrations);
  const connected = Boolean(integration && (integration.id === 'internal_meta_test'
    ? isVerifiedInternalMetaIntegration(activeWorkspace, integration)
    : integration.status === 'connected'));
  const approvedTemplates = bundle.templates.filter((template) => template.status === 'APPROVED' && template.providerApprovalStatus === 'APPROVED').length;
  const cards = [
    { label: 'WhatsApp Cloud API', value: connected ? 'Connected' : 'Not connected', icon: MessageSquare, action: 'integrations' },
    { label: 'Contacts', value: String(bundle.contacts.length), icon: Users, action: 'contacts' },
    { label: 'Approved templates', value: String(approvedTemplates), icon: FileText, action: 'templates' },
    { label: 'Active API keys', value: String(bundle.apiKeys.filter((key) => key.status === 'active').length), icon: KeyRound, action: 'api-keys' },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">{activeWorkspace.name}</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">WhatsApp contacts, approved templates, messages, and API access for this workspace.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => <button key={card.label} type="button" onClick={() => onNavigate(card.action)} className="rounded-xl border border-slate-200 bg-white p-5 text-left transition hover:border-lime-500 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500"><span>{card.label}</span><card.icon className="h-4 w-4 text-emerald-700 dark:text-lime-400" /></div>
          <div className={`mt-3 text-xl font-bold ${card.label === 'WhatsApp Cloud API' ? connected ? 'text-emerald-700 dark:text-lime-400' : 'text-slate-500' : 'text-slate-900 dark:text-slate-100'}`}>{loadingBundle ? '…' : card.value}</div>
          <div className="mt-2 inline-flex items-center gap-1 text-[11px] text-slate-500">Open {card.label.toLowerCase()} <ArrowUpRight className="h-3 w-3" /></div>
        </button>)}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold">Recent messages</h2>
          {bundle.conversations.length === 0 ? <p className="mt-3 text-xs text-slate-500">No chats yet. Add an opted-in contact, then start a chat from Messages.</p> : <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">{bundle.conversations.slice(0, 5).map((conversation) => <button key={conversation.id} type="button" onClick={() => onNavigate('inbox')} className="flex w-full items-center justify-between gap-3 py-3 text-left"><span className="min-w-0"><span className="block truncate text-xs font-medium">{conversation.contactName}</span><span className="block truncate text-[11px] text-slate-500">{conversation.lastMessagePreview || conversation.contactPhone}</span></span>{conversation.unreadCount > 0 && <span className="rounded-full bg-lime-400 px-2 py-1 text-[10px] font-bold text-slate-950">{conversation.unreadCount}</span>}</button>)}</div>}
        </section>
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold">Workspace setup</h2>
          <div className="mt-3 space-y-3 text-xs">
            <div className="flex justify-between gap-3"><span className="text-slate-500">Environment</span><span className="font-medium capitalize">{activeWorkspace.environmentMode}</span></div>
            <div className="flex justify-between gap-3"><span className="text-slate-500">WhatsApp number</span><span className="font-mono">{integration?.displayPhoneNumber || (connected ? integration?.phoneNumberId : null) || 'Not connected'}</span></div>
            <div className="flex justify-between gap-3"><span className="text-slate-500">Webhooks</span><span>{bundle.webhooks.filter((webhook) => webhook.enabled).length} enabled</span></div>
          </div>
          <div className="mt-5 flex flex-wrap gap-2">{[['Messages', 'inbox'], ['Contacts', 'contacts']].map(([label, tab]) => <button key={tab} type="button" onClick={() => onNavigate(tab)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">{label}</button>)}</div>
        </section>
      </div>
    </div>
  );
}
