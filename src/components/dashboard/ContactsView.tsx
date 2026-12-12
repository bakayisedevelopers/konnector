import React, { useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { useApp } from '../../contexts/AppContext.tsx';
import { db } from '../../lib/firebase.ts';
import { auth } from '../../lib/firebase.ts';
import { makeSafeId } from '../../lib/firestoreService.ts';
import { canSendMessages } from '../../shared/constants.ts';
import type { Contact } from '../../shared/types.ts';

export function ContactsView() {
  const { activeWorkspace, activeRole, bundle, refreshBundle } = useApp();
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');

  if (!activeWorkspace) return null;
  const canEdit = canSendMessages(activeRole);

  const filtered = bundle.contacts.filter((c) => {
    const q = search.trim().toLowerCase();
    return !q || c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q);
  });

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = makeSafeId('cnt');
    await setDoc(doc(db, 'workspaces', activeWorkspace.id, 'contacts', id), {
      id,
      workspaceId: activeWorkspace.id,
      name: name.trim(),
      phone: phone.trim(),
      channel: 'whatsapp',
      optInStatus: 'pending',
      tags: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    setName('');
    setPhone('');
    setShowAdd(false);
    await refreshBundle();
  };

  const toggleOptIn = async (contact: Contact) => {
    const next = contact.optInStatus === 'opted_in' ? 'opted_out' : 'opted_in';
    if (!auth.currentUser) return;
    const source = window.prompt('Where was consent given? (for example: website form, written request, or in person)', contact.consentSource || '');
    if (!source?.trim()) return;
    const purpose = window.prompt('What messaging purpose and scope did the person agree to?', contact.consentPurpose || 'WhatsApp customer updates');
    if (!purpose?.trim()) return;
    const evidenceReference = next === 'opted_in'
      ? window.prompt('Enter a real evidence reference or secure record location. Do not invent evidence.', '')
      : undefined;
    const withdrawalReason = next === 'opted_out' ? window.prompt('Reason for withdrawal (or how the opt-out was received):', 'Customer requested opt-out') : undefined;
    if (next === 'opted_in' && !evidenceReference?.trim()) return;
    if (next === 'opted_out' && !withdrawalReason?.trim()) return;
    const token = await auth.currentUser.getIdToken();
    const response = await fetch(`/api/workspaces/${encodeURIComponent(activeWorkspace.id)}/contacts/${encodeURIComponent(contact.id)}/consent`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: next, source, purpose, evidenceReference, withdrawalReason }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data?.error?.message || 'Unable to save consent history.');
    }
    await refreshBundle();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">Contacts</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Workspace-isolated contacts with consent source, scope, evidence reference, operator and withdrawal history.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 self-start"
          >
            <Plus className="w-4 h-4" />
            Add Contact
          </button>
        )}
      </div>

      {showAdd && (
        <form
          onSubmit={handleAddContact}
          className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-end gap-3"
        >
          <div>
            <label className="block text-xs font-medium mb-1">Name</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Phone (E.164)</label>
            <input
              type="text"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+27821234567"
              className="px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300">
            Save Contact
          </button>
        </form>
      )}

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
          <Search className="w-4 h-4 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search contacts..."
            className="w-full text-sm bg-transparent focus:outline-none"
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-3 px-4 font-medium">Name</th>
                <th className="py-3 px-4 font-medium">Phone</th>
                <th className="py-3 px-4 font-medium">Channel</th>
                <th className="py-3 px-4 font-medium">Opt-In Status</th>
                <th className="py-3 px-4 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    No contacts stored in this workspace yet.
                  </td>
                </tr>
              ) : (
                filtered.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">{c.name}</td>
                    <td className="py-3 px-4 font-mono tabular-nums">{c.phone}</td>
                    <td className="py-3 px-4">{c.channel}</td>
                    <td className="py-3 px-4">
                      <span
                        className={
                          c.optInStatus === 'opted_in'
                            ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                            : 'text-red-600 dark:text-red-400 font-medium'
                        }
                      >
                        {c.optInStatus}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => void toggleOptIn(c).catch((err) => window.alert(err instanceof Error ? err.message : 'Consent update failed.'))}
                          className="text-emerald-700 dark:text-lime-400 hover:underline"
                        >
                          {c.optInStatus === 'opted_in' ? 'Record withdrawal' : 'Record opt-in'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
