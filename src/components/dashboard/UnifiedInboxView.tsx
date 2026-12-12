import React, { useEffect, useState } from 'react';
import {
  Clock,
  FileText,
  Image as ImageIcon,
  MessageSquarePlus,
  Send,
  Sparkles,
  Tag,
  UserCheck,
} from 'lucide-react';
import {
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { useApp } from '../../contexts/AppContext.tsx';
import { auth, db } from '../../lib/firebase.ts';
import {
  logWorkspaceAudit,
  makeSafeId,
  subscribeConversationMessages,
  subscribeConversationNotes,
} from '../../lib/firestoreService.ts';
import { canSendMessages } from '../../shared/constants.ts';
import type { Conversation, InternalNote, Message, MessageType } from '../../shared/types.ts';

function formatCountdown(expiresAt?: string): { active: boolean; label: string } {
  if (!expiresAt) return { active: false, label: 'Window closed — template required' };
  const ms = Date.parse(expiresAt) - Date.now();
  if (Number.isNaN(ms) || ms <= 0) return { active: false, label: '24h window expired — template required' };
  const hours = Math.floor(ms / (1000 * 60 * 60));
  const mins = Math.floor((ms % (1000 * 60 * 60)) / (1000 * 60));
  return { active: true, label: `${hours}h ${mins}m remaining in 24h window` };
}

export function UnifiedInboxView() {
  const { activeWorkspace, activeRole, user, bundle, apiFetch, refreshBundle, isSuperAdmin } = useApp();
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'pending' | 'resolved'>('all');
  const [messages, setMessages] = useState<Message[]>([]);
  const [notes, setNotes] = useState<InternalNote[]>([]);
  const [composerType, setComposerType] = useState<'text' | 'template' | 'image'>('text');
  const [textInput, setTextInput] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [templateParams, setTemplateParams] = useState<string[]>([]);
  const [noteInput, setNoteInput] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [newContactName, setNewContactName] = useState('');
  const [newContactPhone, setNewContactPhone] = useState('');
  const [showNewThread, setShowNewThread] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedConv =
    bundle.conversations.find((c) => c.id === selectedConvId) || bundle.conversations[0] || null;

  useEffect(() => {
    if (!activeWorkspace || !selectedConv) {
      setMessages([]);
      setNotes([]);
      return;
    }
    const unsubMsgs = subscribeConversationMessages(activeWorkspace.id, selectedConv.id, setMessages);
    const unsubNotes = subscribeConversationNotes(activeWorkspace.id, selectedConv.id, setNotes);
    return () => {
      unsubMsgs();
      unsubNotes();
    };
  }, [activeWorkspace?.id, selectedConv?.id]);

  if (!activeWorkspace) return null;

  const canSend = canSendMessages(activeRole);
  const whatsappInt = bundle.integrations.find((i) => i.provider === 'whatsapp' && i.status === 'connected');
  const contact = selectedConv
    ? bundle.contacts.find((c) => c.id === selectedConv.contactId)
    : undefined;
  const windowState = formatCountdown(selectedConv?.customerServiceWindowExpiresAt);
  const selectedTemplate = bundle.templates.find((item) => item.id === selectedTemplateId);
  const selectedTemplateParamCount = selectedTemplate
    ? (String(selectedTemplate.bodyText || '').match(/\{\{\d+\}\}/g) || []).length
    : 0;

  const downloadMetaMedia = async (message: Message) => {
    if (!auth.currentUser || !message.mediaId) return;
    try {
      const token = await auth.currentUser.getIdToken();
      const response = await fetch(`/api/workspaces/${encodeURIComponent(activeWorkspace.id)}/messages/${encodeURIComponent(message.id)}/media`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error('Could not securely download message media.');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = message.mediaFileName || `whatsapp-${message.type}`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (err) { setError(err instanceof Error ? err.message : 'Media download failed.'); }
  };

  const filteredConversations = bundle.conversations.filter((c) => {
    const matchesStatus = statusFilter === 'all' || c.status === statusFilter;
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      c.contactName.toLowerCase().includes(q) ||
      c.contactPhone.toLowerCase().includes(q) ||
      (c.lastMessagePreview || '').toLowerCase().includes(q);
    return matchesStatus && matchesSearch;
  });

  const handleCreateConversation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!whatsappInt) {
      setError('Connect a WhatsApp Cloud API integration first.');
      return;
    }
    setError(null);
    const contactId = makeSafeId('cnt');
    const convId = makeSafeId('conv');
    const batch = writeBatch(db);
    batch.set(doc(db, 'workspaces', activeWorkspace.id, 'contacts', contactId), {
      id: contactId,
      workspaceId: activeWorkspace.id,
      name: newContactName.trim(),
      phone: newContactPhone.trim(),
      channel: 'whatsapp',
      optInStatus: 'pending',
      tags: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'workspaces', activeWorkspace.id, 'conversations', convId), {
      id: convId,
      workspaceId: activeWorkspace.id,
      integrationId: whatsappInt.id,
      contactId,
      contactName: newContactName.trim(),
      contactPhone: newContactPhone.trim(),
      channel: 'whatsapp',
      status: 'open',
      unreadCount: 0,
      lastMessagePreview: 'New conversation started',
      tags: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    setSelectedConvId(convId);
    setShowNewThread(false);
    setNewContactName('');
    setNewContactPhone('');
    await refreshBundle();
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConv || !user) return;
    setError(null);
    setSending(true);
    try {
      const tpl = bundle.templates.find((t) => t.id === selectedTemplateId);
      const msgType: MessageType = composerType;
      const customerInitiatedReply = msgType === 'text' && windowState.active && Boolean(selectedConv.lastInboundAt) && contact?.optInStatus !== 'opted_out';
      if (!contact || (contact.optInStatus !== 'opted_in' && !customerInitiatedReply)) {
        throw new Error('Record the recipient’s WhatsApp permission in Contacts before sending, unless replying to a customer-initiated conversation within its 24-hour window.');
      }
      if (msgType === 'template' && !tpl) {
        throw new Error('Select an approved message template.');
      }
      if (msgType === 'template' && tpl?.status !== 'APPROVED') {
        throw new Error('Only a Meta-approved template can be sent.');
      }
      if (msgType === 'template' && tpl?.source !== 'meta') {
        throw new Error('Only templates synchronized from Meta can be sent. Local drafts must be submitted and approved first.');
      }

      const res = await apiFetch<{
        success: boolean;
        messageId: string;
        providerMessageId: string;
        isSimulated: boolean;
      }>('/api/messages/send', {
        method: 'POST',
        body: JSON.stringify({
          workspaceId: activeWorkspace.id,
          integrationId: selectedConv.integrationId,
          conversationId: selectedConv.id,
          to: selectedConv.contactPhone,
          type: msgType,
          text: msgType === 'template' ? tpl?.bodyText : textInput.trim(),
          templateName: tpl?.name,
          templateLanguage: tpl?.language,
          templateParams: msgType === 'template' ? templateParams : undefined,
          mediaUrl: msgType === 'image' ? mediaUrl.trim() : undefined,
          customerServiceWindowExpiresAt: selectedConv.customerServiceWindowExpiresAt,
        }),
      });

      if (!res.messageId || !res.providerMessageId) throw new Error('The server did not confirm the WhatsApp message reference.');

      const date = new Date().toISOString().slice(0, 10);
      const usageId = `${activeWorkspace.id}_${date}_wa`;
      await setDoc(
        doc(db, 'workspaces', activeWorkspace.id, 'usage_records', usageId),
        {
          id: usageId,
          workspaceId: activeWorkspace.id,
          date,
          channel: 'whatsapp',
          category: msgType === 'template' ? 'UTILITY' : 'SERVICE',
          incomingMessages: 0,
          outgoingMessages: messages.filter((m) => m.direction === 'outbound').length + 1,
          deliveredMessages: messages.filter((m) => m.direction === 'outbound' && ['delivered', 'read'].includes(m.status)).length,
          failedMessages: 0,
          apiRequests: 1,
          webhookDeliveries: 0,
          estimatedCostUsd: res.isSimulated ? 0 : 0.0076,
          estimatedCostZar: res.isSimulated ? 0 : 0.138,
          isSimulated: res.isSimulated,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      setTextInput('');
      setMediaUrl('');
      setTemplateParams([]);
      await refreshBundle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Message send failed.');
    } finally {
      setSending(false);
    }
  };

  const handleSimulateInbound = async () => {
    if (!selectedConv) return;
    setError(null);
    try {
      const res = await apiFetch<{
        messageId: string;
        providerMessageId: string;
        customerServiceWindowExpiresAt: string;
      }>('/api/messages/simulate-inbound', {
        method: 'POST',
        body: JSON.stringify({
          workspaceId: activeWorkspace.id,
          integrationId: selectedConv.integrationId,
          from: selectedConv.contactPhone,
          contactName: selectedConv.contactName,
          text: 'Hello! Checking on my booking status.',
        }),
      });

      if (!res.messageId || !res.providerMessageId) throw new Error('The simulation did not return its stored message reference.');
      await refreshBundle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Inbound simulation failed.');
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConv || !user || !noteInput.trim()) return;
    const noteId = makeSafeId('note');
    await setDoc(doc(db, 'workspaces', activeWorkspace.id, 'conversations', selectedConv.id, 'notes', noteId), {
      id: noteId,
      workspaceId: activeWorkspace.id,
      conversationId: selectedConv.id,
      authorUid: user.uid,
      authorName: user.displayName || user.email || 'Agent',
      body: noteInput.trim(),
      createdAt: serverTimestamp(),
    });
    setNoteInput('');
  };

  const handleStatusChange = async (status: Conversation['status']) => {
    if (!selectedConv) return;
    await updateDoc(doc(db, 'workspaces', activeWorkspace.id, 'conversations', selectedConv.id), {
      status,
      updatedAt: serverTimestamp(),
    });
    await logWorkspaceAudit(activeWorkspace.id, 'conversation.status_updated', 'conversation', `Marked conversation ${status}`, selectedConv.id);
    await refreshBundle();
  };

  const handleAddTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConv || !tagInput.trim()) return;
    const nextTags = Array.from(new Set([...(selectedConv.tags || []), tagInput.trim().slice(0, 30)])).slice(0, 10);
    await updateDoc(doc(db, 'workspaces', activeWorkspace.id, 'conversations', selectedConv.id), {
      tags: nextTags,
      updatedAt: serverTimestamp(),
    });
    setTagInput('');
    await refreshBundle();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Unified Inbox
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Multi-channel conversation workspace with live Firestore listeners and 24-hour WhatsApp window enforcement.
          </p>
        </div>
        {canSend && (
          <button
            type="button"
            onClick={() => setShowNewThread((v) => !v)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 self-start"
          >
            <MessageSquarePlus className="w-4 h-4" />
            New Conversation
          </button>
        )}
      </div>

      {showNewThread && (
        <form
          onSubmit={handleCreateConversation}
          className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-end gap-3"
        >
          <div>
            <label className="block text-xs font-medium mb-1">Contact Name</label>
            <input
              type="text"
              required
              value={newContactName}
              onChange={(e) => setNewContactName(e.target.value)}
              placeholder="Thabo Ndlovu"
              className="px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">WhatsApp Number (E.164)</label>
            <input
              type="text"
              required
              value={newContactPhone}
              onChange={(e) => setNewContactPhone(e.target.value)}
              placeholder="+27821234567"
              className="px-3 py-1.5 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300"
          >
            Start Thread
          </button>
        </form>
      )}

      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="grid lg:grid-cols-12 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden min-h-[600px]">
        {/* Conversation List */}
        <div className="lg:col-span-3 border-r border-slate-200 dark:border-slate-800 flex flex-col">
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search contacts or phone..."
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
            <div className="flex items-center gap-1">
              {(['all', 'open', 'pending', 'resolved'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`flex-1 py-1 text-[11px] font-semibold rounded capitalize ${
                    statusFilter === st
                      ? 'bg-lime-400 text-slate-950'
                      : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {filteredConversations.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No conversations match your filter.
              </div>
            ) : (
              filteredConversations.map((conv) => (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => setSelectedConvId(conv.id)}
                  className={`w-full text-left p-3.5 transition-colors ${
                    selectedConv?.id === conv.id
                      ? 'bg-lime-100/70 dark:bg-lime-950/35'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {conv.contactName}
                    </span>
                    {conv.unreadCount > 0 && (
                      <span className="text-[11px] font-mono font-semibold text-emerald-700 dark:text-lime-400">
                        {conv.unreadCount} new
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                    WhatsApp · {conv.contactPhone}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400 truncate mt-1">
                    {conv.lastMessagePreview || 'No messages yet'}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Message Thread & Composer */}
        <div className="lg:col-span-6 flex flex-col border-r border-slate-200 dark:border-slate-800">
          {!selectedConv ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2 text-slate-500">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                Select or start a conversation
              </p>
              <p className="text-xs max-w-sm">
                Messages synchronize in real time via Firestore and route through your connected WhatsApp Cloud API channel.
              </p>
            </div>
          ) : (
            <>
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {selectedConv.contactName} · <span className="font-mono text-xs">{selectedConv.contactPhone}</span>
                  </div>
                  <div
                    className={`inline-flex items-center gap-1.5 text-xs mt-0.5 ${
                      windowState.active
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    {windowState.label}
                  </div>
                </div>

                {canSend && isSuperAdmin && activeWorkspace.isReviewWorkspace && (
                  <button
                    type="button"
                    onClick={handleSimulateInbound}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                    Simulate Inbound (Test)
                  </button>
                )}
              </div>

              <div className="flex-1 p-5 overflow-y-auto space-y-3 bg-stone-50/50 dark:bg-zinc-950/40 max-h-[420px]">
                {messages.length === 0 ? (
                  <div className="text-center text-xs text-slate-500 py-10">
                    No messages yet. Incoming customer messages open a 24-hour reply window. You can also send an approved Meta template.
                  </div>
                ) : (
                  messages.map((m) => (
                    <div
                      key={m.id}
                      className={`flex flex-col ${m.direction === 'outbound' ? 'items-end' : 'items-start'}`}
                    >
                      <div
                        className={`max-w-[80%] rounded-xl px-4 py-2.5 text-sm ${
                          m.direction === 'outbound'
                            ? 'bg-lime-300 text-slate-950 dark:bg-lime-400 dark:text-slate-950'
                            : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {m.mediaUrl && (
                          <div className="text-xs underline mb-1 break-all">{m.mediaUrl}</div>
                        )}
                        {m.mediaId && !m.isSimulated && (
                          <button type="button" onClick={() => void downloadMetaMedia(m)} className="text-xs underline mb-1 block">
                            Download {m.type} attachment
                          </button>
                        )}
                        <p className="whitespace-pre-wrap">{m.text}</p>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 mt-1">
                        {m.type} · {m.status} {m.isSimulated ? '· SIMULATED' : ''}
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Composer */}
              <form onSubmit={handleSendMessage} className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setComposerType('text')}
                    className={`px-2.5 py-1 text-xs font-semibold rounded ${
                      composerType === 'text' ? 'bg-lime-400 text-slate-950' : 'bg-slate-100 dark:bg-slate-800 font-medium'
                    }`}
                  >
                    Text
                  </button>
                  <button
                    type="button"
                    onClick={() => setComposerType('template')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded ${
                      composerType === 'template' ? 'bg-lime-400 text-slate-950' : 'bg-slate-100 dark:bg-slate-800 font-medium'
                    }`}
                  >
                    <FileText className="w-3 h-3" /> Template
                  </button>
                  <button
                    type="button"
                    onClick={() => setComposerType('image')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded ${
                      composerType === 'image' ? 'bg-lime-400 text-slate-950' : 'bg-slate-100 dark:bg-slate-800 font-medium'
                    }`}
                  >
                    <ImageIcon className="w-3 h-3" /> Media URL
                  </button>
                </div>

                {!windowState.active && composerType !== 'template' && (
                  <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
                    The 24-hour customer service window is closed. Switch to Template mode to send an approved business-initiated message, or simulate an inbound customer reply.
                  </div>
                )}

                {composerType === 'template' ? (
                  <>
                    <select
                      required
                      value={selectedTemplateId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        const nextTemplate = bundle.templates.find((item) => item.id === nextId);
                        setSelectedTemplateId(nextId);
                        setTemplateParams(Array.from({ length: nextTemplate ? (String(nextTemplate.bodyText || '').match(/\{\{\d+\}\}/g) || []).length : 0 }, () => ''));
                      }}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="">Select approved Meta template...</option>
                      {bundle.templates.filter((t) => t.source === 'meta' && t.status === 'APPROVED' && t.providerApprovalStatus === 'APPROVED').map((t) => (
                        <option key={t.id} value={t.id}>{t.name} ({t.category} · {t.language})</option>
                      ))}
                    </select>
                    {selectedTemplate && selectedTemplateParamCount > 0 && (
                      <div className="grid gap-2 sm:grid-cols-2">
                        {Array.from({ length: selectedTemplateParamCount }, (_, index) => (
                          <label key={`${selectedTemplate.id}-parameter-${index}`} className="text-xs font-medium text-slate-600 dark:text-slate-300">
                            Template parameter {index + 1}
                            <input required value={templateParams[index] || ''} onChange={(event) => setTemplateParams((current) => current.map((value, itemIndex) => itemIndex === index ? event.target.value : value))} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
                          </label>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    {composerType === 'image' && (
                      <input
                        type="url"
                        required
                        value={mediaUrl}
                        onChange={(e) => setMediaUrl(e.target.value)}
                        placeholder="https://example.com/image.jpg"
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    )}
                    <div className="flex gap-2">
                      <input
                        type="text"
                        required={composerType === 'text'}
                        disabled={!canSend || !windowState.active}
                        value={textInput}
                        onChange={(e) => setTextInput(e.target.value)}
                        placeholder="Type a WhatsApp reply..."
                        className="flex-1 px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-50"
                      />
                      <button
                        type="submit"
                        disabled={sending || !canSend || !windowState.active}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                        Send
                      </button>
                    </div>
                  </>
                )}

                {composerType === 'template' && (
                  <button
                    type="submit"
                    disabled={sending || !canSend || !selectedTemplateId || templateParams.some((item) => !item.trim())}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Send Approved Template
                  </button>
                )}
              </form>
            </>
          )}
        </div>

        {/* Contact Details, Assignment & Internal Notes */}
        <div className="lg:col-span-3 p-4 space-y-5 bg-slate-50/40 dark:bg-slate-950/30">
          {selectedConv ? (
            <>
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Conversation Controls
                </h3>
                <select
                  value={selectedConv.status}
                  onChange={(e) => handleStatusChange(e.target.value as Conversation['status'])}
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="open">Status: Open</option>
                  <option value="pending">Status: Pending</option>
                  <option value="resolved">Status: Resolved</option>
                  <option value="closed">Status: Closed</option>
                </select>
                <div className="text-xs text-slate-500 flex items-center gap-1.5 pt-1">
                  <UserCheck className="w-3.5 h-3.5" />
                  Opt-in: <span className="font-medium">{contact?.optInStatus || 'pending'}</span>
                </div>
              </div>

              <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5" /> Tags
                </h3>
                <div className="text-xs text-slate-600 dark:text-slate-400">
                  {(selectedConv.tags && selectedConv.tags.length > 0)
                    ? selectedConv.tags.join(' · ')
                    : 'No tags assigned'}
                </div>
                <form onSubmit={handleAddTag} className="flex gap-1.5">
                  <input
                    type="text"
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    placeholder="Add tag..."
                    className="flex-1 px-2.5 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <button type="submit" className="px-2.5 py-1 text-xs rounded bg-slate-200 dark:bg-slate-800">
                    Add
                  </button>
                </form>
              </div>

              <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Internal Team Notes
                </h3>
                <div className="space-y-2 max-h-44 overflow-y-auto">
                  {notes.length === 0 ? (
                    <p className="text-xs text-slate-500">No internal notes yet.</p>
                  ) : (
                    notes.map((n) => (
                      <div key={n.id} className="p-2.5 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-900/50 text-xs">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{n.authorName}</div>
                        <p className="text-slate-700 dark:text-slate-300 mt-0.5">{n.body}</p>
                      </div>
                    ))
                  )}
                </div>
                <form onSubmit={handleAddNote} className="space-y-2">
                  <textarea
                    rows={2}
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    placeholder="Add internal note (never sent to customer)..."
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <button
                    type="submit"
                    className="w-full py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Save Note
                  </button>
                </form>
              </div>
            </>
          ) : (
            <p className="text-xs text-slate-500">Select a conversation to view contact details.</p>
          )}
        </div>
      </div>
    </div>
  );
}
