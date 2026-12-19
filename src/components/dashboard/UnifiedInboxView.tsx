import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Clock,
  FileText,
  Image as ImageIcon,
  MessageSquarePlus,
  Send,
} from 'lucide-react';
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useApp } from '../../contexts/AppContext.tsx';
import { auth, db } from '../../lib/firebase.ts';
import { formatCustomerServiceWindow, timestampToDate } from '../../lib/customerServiceWindow.ts';
import { selectWorkspaceWhatsAppIntegration } from '../../lib/internalMetaWorkspace.ts';
import {
  subscribeConversationMessages,
} from '../../lib/firestoreService.ts';
import { canSendMessages } from '../../shared/constants.ts';
import type { Conversation, Message, MessageType } from '../../shared/types.ts';

export function UnifiedInboxView({ onOpenContacts }: { onOpenContacts: () => void }) {
  const { activeWorkspace, activeRole, user, bundle, apiFetch, refreshBundle } = useApp();
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [mobileChatOpen, setMobileChatOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const [conversationOverride, setConversationOverride] = useState<Conversation | null>(null);
  const [search, setSearch] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [composerType, setComposerType] = useState<'text' | 'template' | 'image'>('text');
  const [textInput, setTextInput] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [templateParams, setTemplateParams] = useState<string[]>([]);
  const [selectedContactId, setSelectedContactId] = useState('');
  const [showNewThread, setShowNewThread] = useState(false);
  const [creatingChat, setCreatingChat] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [windowNow, setWindowNow] = useState(() => Date.now());
  const [liveConversationWindow, setLiveConversationWindow] = useState<{
    conversationId: string;
    lastInboundAt: unknown;
    customerServiceWindowExpiresAt: unknown;
  } | null>(null);

  useEffect(() => {
    const mobileQuery = window.matchMedia('(max-width: 1023px)');
    const updateViewport = () => setIsMobileViewport(mobileQuery.matches);
    updateViewport();
    mobileQuery.addEventListener('change', updateViewport);
    return () => mobileQuery.removeEventListener('change', updateViewport);
  }, []);

  const selectedConv = isMobileViewport && !mobileChatOpen
    ? null
    : selectedConvId
    ? bundle.conversations.find((conversation) => conversation.id === selectedConvId)
      || (conversationOverride?.id === selectedConvId ? conversationOverride : null)
    : bundle.conversations[0] || null;

  useEffect(() => {
    if (!activeWorkspace || !selectedConv) {
      setMessages([]);
      return;
    }
    const unsubMsgs = subscribeConversationMessages(activeWorkspace.id, selectedConv.id, setMessages);
    return () => unsubMsgs();
  }, [activeWorkspace?.id, selectedConv?.id]);

  useEffect(() => {
    if (!activeWorkspace || !selectedConv) {
      setLiveConversationWindow(null);
      return;
    }
    setLiveConversationWindow(null);
    const conversationRef = doc(db, 'workspaces', activeWorkspace.id, 'conversations', selectedConv.id);
    return onSnapshot(conversationRef, (snapshot) => {
      if (!snapshot.exists()) {
        setLiveConversationWindow(null);
        return;
      }
      const data = snapshot.data();
      setLiveConversationWindow({
        conversationId: snapshot.id,
        lastInboundAt: data.lastInboundAt,
        customerServiceWindowExpiresAt: data.customerServiceWindowExpiresAt,
      });
    }, () => setLiveConversationWindow(null));
  }, [activeWorkspace?.id, selectedConv?.id]);

  useEffect(() => {
    const refreshWindowClock = () => setWindowNow(Date.now());
    const intervalId = window.setInterval(refreshWindowClock, 15_000);
    document.addEventListener('visibilitychange', refreshWindowClock);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', refreshWindowClock);
    };
  }, []);

  if (!activeWorkspace) return null;

  const canSend = canSendMessages(activeRole);
  const whatsappInt = selectWorkspaceWhatsAppIntegration(activeWorkspace, bundle.integrations);
  const contact = selectedConv
    ? bundle.contacts.find((c) => c.id === selectedConv.contactId)
    : undefined;
  const effectiveWindowData = selectedConv && liveConversationWindow?.conversationId === selectedConv.id
    ? liveConversationWindow
    : selectedConv;
  const windowState = formatCustomerServiceWindow(effectiveWindowData?.customerServiceWindowExpiresAt, windowNow);
  const hasInboundTimestamp = Boolean(timestampToDate(effectiveWindowData?.lastInboundAt));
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

  const normalizePhone = (phone: string) => phone.replace(/\D/g, '');
  const visibleConversationKeys = new Set<string>();
  const filteredConversations = bundle.conversations.filter((c) => {
    const uniqueKey = normalizePhone(c.contactPhone) || c.contactId;
    if (visibleConversationKeys.has(uniqueKey)) return false;
    visibleConversationKeys.add(uniqueKey);
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      c.contactName.toLowerCase().includes(q) ||
      c.contactPhone.toLowerCase().includes(q) ||
      (c.lastMessagePreview || '').toLowerCase().includes(q);
    return matchesSearch;
  });

  const contactsWithConversation = new Set(bundle.conversations.flatMap((conversation) => {
    const matches = bundle.contacts.filter((item) => item.id === conversation.contactId || normalizePhone(item.phone) === normalizePhone(conversation.contactPhone));
    return matches.map((item) => item.id);
  }));
  const phoneCounts = new Map<string, number>();
  bundle.contacts.forEach((item) => phoneCounts.set(normalizePhone(item.phone), (phoneCounts.get(normalizePhone(item.phone)) || 0) + 1));
  const duplicateContactNumbers = [...phoneCounts.values()].some((count) => count > 1);
  const unthreadedContacts = bundle.contacts.filter((item) => !contactsWithConversation.has(item.id) && phoneCounts.get(normalizePhone(item.phone)) === 1);
  const availableContacts = unthreadedContacts.filter((item) => item.optInStatus === 'opted_in');

  const handleCreateConversation = async (e: React.FormEvent) => {
    e.preventDefault();
    const selectedContact = bundle.contacts.find((item) => item.id === selectedContactId);
    if (!selectedContact) {
      setError('Choose a saved contact to start a chat.');
      return;
    }
    if (!whatsappInt) {
      setError('Connect a WhatsApp Cloud API integration first.');
      return;
    }
    setError(null);
    setCreatingChat(true);
    try {
      const conversationCollection = collection(db, 'workspaces', activeWorkspace.id, 'conversations');
      const [byContact, byPhone] = await Promise.all([
        getDocs(query(conversationCollection, where('contactId', '==', selectedContact.id), limit(2))),
        getDocs(query(conversationCollection, where('contactPhone', '==', selectedContact.phone), limit(2))),
      ]);
      const matchingConversations = [...byContact.docs, ...byPhone.docs]
        .filter((snapshot) => snapshot.get('contactId') === selectedContact.id || normalizePhone(String(snapshot.get('contactPhone') || '')) === normalizePhone(selectedContact.phone));
      if (new Set(matchingConversations.map((snapshot) => snapshot.id)).size > 1) throw new Error('More than one existing chat matches this contact. Ask a workspace administrator to reconcile the duplicate records before messaging.');
      const existingConversation = matchingConversations[0];
      if (existingConversation) {
        setSelectedConvId(existingConversation.id);
        setConversationOverride({ ...existingConversation.data(), id: existingConversation.id } as Conversation);
        setMobileChatOpen(true);
        setSelectedContactId('');
        setShowNewThread(false);
        await refreshBundle();
        return;
      }
      const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${whatsappInt.id}:${selectedContact.id}`));
      const digestHex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
      const convId = `conv_${digestHex.slice(0, 32)}`;
      const convRef = doc(db, 'workspaces', activeWorkspace.id, 'conversations', convId);
      const resolvedId = await runTransaction(db, async (transaction) => {
        const [contactSnapshot, deterministic] = await Promise.all([
          transaction.get(doc(db, 'workspaces', activeWorkspace.id, 'contacts', selectedContact.id)),
          transaction.get(convRef),
        ]);
        if (!contactSnapshot.exists()) throw new Error('This contact is no longer available. Refresh Contacts and try again.');
        if (!deterministic.exists()) transaction.set(convRef, {
          id: convId, workspaceId: activeWorkspace.id, integrationId: whatsappInt.id,
          contactId: selectedContact.id, contactName: selectedContact.name, contactPhone: selectedContact.phone,
          channel: 'whatsapp', status: 'open', unreadCount: 0, lastMessagePreview: '', tags: [],
          createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
        });
        return convId;
      });
      setSelectedConvId(resolvedId);
      setConversationOverride({
        id: resolvedId, workspaceId: activeWorkspace.id, integrationId: whatsappInt.id,
        contactId: selectedContact.id, contactName: selectedContact.name, contactPhone: selectedContact.phone,
        channel: 'whatsapp', status: 'open', unreadCount: 0, createdAt: new Date(), updatedAt: new Date(),
      });
      setMobileChatOpen(true);
      setSelectedContactId('');
      setShowNewThread(false);
      await refreshBundle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start this chat.');
    } finally {
      setCreatingChat(false);
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConv || !user) return;
    setError(null);
    setSending(true);
    try {
      const tpl = bundle.templates.find((t) => t.id === selectedTemplateId);
      const msgType: MessageType = composerType;
      const customerInitiatedReply = msgType === 'text' && windowState.active && hasInboundTimestamp && contact?.optInStatus !== 'opted_out';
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
          customerServiceWindowExpiresAt: windowState.expiresAt?.toISOString(),
        }),
      });

      if (!res.messageId || !res.providerMessageId) throw new Error('The server did not confirm the WhatsApp message reference.');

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

  const selectConversation = (conversationId: string) => {
    setSelectedConvId(conversationId);
    setConversationOverride(null);
    setMobileChatOpen(true);
    const conversation = bundle.conversations.find((item) => item.id === conversationId);
    if (conversation && conversation.unreadCount > 0) {
      void updateDoc(doc(db, 'workspaces', activeWorkspace.id, 'conversations', conversationId), {
        unreadCount: 0,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  };

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 max-w-full flex-col gap-3 overflow-hidden">
      <div className={`${isMobileViewport && mobileChatOpen ? 'hidden' : 'flex'} flex-col justify-between gap-3 sm:flex-row sm:items-center lg:flex`}>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Messages
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            WhatsApp conversations and message history for this workspace.
          </p>
        </div>
        {canSend && (
          <button
            type="button"
            onClick={() => setShowNewThread((v) => !v)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 self-start"
          >
            <MessageSquarePlus className="w-4 h-4" />
            New chat
          </button>
        )}
      </div>

      {showNewThread && (
        <form onSubmit={handleCreateConversation} className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:flex-row sm:items-end">
          {availableContacts.length > 0 ? <>
            <label className="min-w-0 flex-1 text-xs font-medium">Choose a contact without an existing chat
              <select required value={selectedContactId} onChange={(event) => setSelectedContactId(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
                <option value="">Select contact…</option>
                {availableContacts.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.phone}</option>)}
              </select>
            </label>
            <button type="submit" disabled={creatingChat || !selectedContactId} className="rounded-lg bg-lime-400 px-4 py-2 text-xs font-semibold text-slate-950 disabled:opacity-50">{creatingChat ? 'Opening…' : 'Open chat'}</button>
          </> : <div className="flex w-full flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
            <span>{bundle.contacts.length === 0 ? 'Add a contact before starting a chat.' : duplicateContactNumbers ? 'Some contacts share a phone number. Resolve duplicate contact records before starting another chat.' : unthreadedContacts.length > 0 ? 'Record WhatsApp opt-in for a contact in Contacts before starting a new business-initiated chat.' : 'Every saved contact already has a chat.'}</span>
            <button type="button" onClick={onOpenContacts} className="font-semibold text-emerald-700 underline dark:text-lime-400">Go to Contacts</button>
          </div>}
        </form>
      )}

      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="grid min-h-0 flex-1 w-full min-w-0 max-w-full grid-cols-1 grid-rows-[minmax(0,1fr)] overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:grid-rows-1 lg:grid-cols-[minmax(240px,0.85fr)_minmax(0,2fr)]">
        {/* Conversation List */}
        <div className="hidden min-h-0 max-h-none min-w-0 flex-col border-b border-slate-200 dark:border-slate-800 lg:flex lg:border-b-0 lg:border-r">
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search contacts or phone..."
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto scrollbar-hidden divide-y divide-slate-100 dark:divide-slate-800">
            {filteredConversations.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No chats match your search.
              </div>
            ) : (
              filteredConversations.map((conv) => (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => selectConversation(conv.id)}
                  className={`w-full min-w-0 text-left p-3.5 transition-colors ${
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
                        {conv.unreadCount}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 break-all text-[11px] font-mono text-slate-500">
                    WhatsApp · {conv.contactPhone}
                  </div>
                  <div className="mt-1 break-words text-xs text-slate-600 dark:text-slate-400 [overflow-wrap:anywhere]">
                    {conv.lastMessagePreview || 'No messages yet'}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        {/* WhatsApp-style mobile chat list. Desktop continues to use the list above. */}
        <div className={`${mobileChatOpen ? 'hidden' : 'flex'} min-h-0 min-w-0 flex-col lg:hidden`}>
          <div className="border-b border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search chats"
              aria-label="Search chats"
              className="w-full rounded-full border border-slate-200 bg-white px-4 py-2.5 text-sm outline-none focus:border-lime-400 dark:border-slate-700 dark:bg-slate-900"
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto scrollbar-hidden divide-y divide-slate-100 dark:divide-slate-800">
            {filteredConversations.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-slate-500">
                <span className="flex h-14 w-14 items-center justify-center rounded-full bg-lime-100 text-xl font-semibold text-emerald-800 dark:bg-lime-950/50 dark:text-lime-300">K</span>
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">No chats yet</p>
                <p className="max-w-xs text-xs">Start a chat with a saved contact to see your WhatsApp conversations here.</p>
              </div>
            ) : filteredConversations.map((conv) => {
              const initials = conv.contactName.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase() || '?';
              const lastActivity = timestampToDate(conv.updatedAt);
              const activityLabel = lastActivity
                ? new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(lastActivity)
                : '';
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => selectConversation(conv.id)}
                  className="flex w-full min-w-0 items-center gap-3 px-3.5 py-3.5 text-left transition-colors hover:bg-lime-50/70 dark:hover:bg-lime-950/20"
                >
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-sm font-semibold text-emerald-900 dark:bg-emerald-950 dark:text-lime-300" aria-hidden="true">{initials}</span>
                  <span className="min-w-0 flex-1 border-b border-slate-100 pb-0.5 dark:border-slate-800">
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">{conv.contactName}</span>
                      <span className={`shrink-0 text-[10px] ${conv.unreadCount > 0 ? 'font-semibold text-emerald-700 dark:text-lime-400' : 'text-slate-500'}`}>{activityLabel}</span>
                    </span>
                    <span className="mt-1 flex items-center justify-between gap-2">
                      <span className="min-w-0 flex-1 truncate text-xs text-slate-600 dark:text-slate-400">{conv.lastMessagePreview || conv.contactPhone || 'No messages yet'}</span>
                      {conv.unreadCount > 0 && <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-lime-400 px-1.5 text-[10px] font-bold text-slate-950">{conv.unreadCount > 99 ? '99+' : conv.unreadCount}</span>}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Message Thread & Composer */}
        <div className={`${mobileChatOpen ? 'flex' : 'hidden'} min-h-0 min-w-0 flex-col overflow-hidden lg:flex lg:border-b-0`}>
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
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-3 py-3.5 dark:border-slate-800 sm:px-5">
                <div className="flex min-w-0 max-w-full items-center gap-2">
                  <button type="button" onClick={() => setMobileChatOpen(false)} aria-label="Back to chats" className="-ml-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 lg:hidden">
                    <ArrowLeft className="h-5 w-5" />
                  </button>
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-semibold text-emerald-900 dark:bg-emerald-950 dark:text-lime-300 lg:hidden" aria-hidden="true">{selectedConv.contactName.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase() || '?'}</span>
                  <div className="min-w-0 max-w-full">
                    <div className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100 lg:break-words lg:[overflow-wrap:anywhere]">
                      {selectedConv.contactName}<span className="hidden lg:inline"> · </span><span className="block truncate font-mono text-[11px] font-normal text-slate-500 lg:inline lg:text-xs">{selectedConv.contactPhone}</span>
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
                  {windowState.expiryLabel && (
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {windowState.expiryLabel}
                    </div>
                  )}
                  </div>
                </div>

              </div>

              <div className="min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto scrollbar-hidden bg-stone-50/50 p-4 dark:bg-zinc-950/40 sm:p-5">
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
                        className={`min-w-0 max-w-[90%] break-words rounded-xl px-4 py-2.5 text-sm [overflow-wrap:anywhere] sm:max-w-[80%] ${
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
                        <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{m.text}</p>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 mt-1">
                        {m.type} · {m.status} {m.isSimulated ? '· SIMULATED' : ''}
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Composer */}
              <form onSubmit={handleSendMessage} className="min-w-0 space-y-3 border-t border-slate-200 p-3 dark:border-slate-800 sm:p-4">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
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
                    The 24-hour customer service window is closed. Choose an approved Meta template to send a business-initiated message.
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
                    <div className="flex min-w-0 gap-2">
                      <input
                        type="text"
                        required={composerType === 'text'}
                        disabled={!canSend || !windowState.active}
                        value={textInput}
                        onChange={(e) => setTextInput(e.target.value)}
                        placeholder="Type a WhatsApp reply..."
                        className="min-w-0 flex-1 px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-50"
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

      </div>
    </div>
  );
}
