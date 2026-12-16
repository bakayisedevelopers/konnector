import React, { useEffect, useState } from 'react';
import { Check, Clock3, Plus, Trash2, Users, Workflow } from 'lucide-react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { useApp } from '../../contexts/AppContext.tsx';
import { db } from '../../lib/firebase.ts';
import { logWorkspaceAudit, slugify, updateWorkspaceDetails } from '../../lib/firestoreService.ts';
import { canManageWorkspaceSettings } from '../../shared/constants.ts';
import type { WorkspaceRole } from '../../shared/types.ts';

export function TeamMembersView() {
  const { activeWorkspace, activeRole, bundle, refreshBundle, refreshWorkspaces } = useApp();
  const [memberUid, setMemberUid] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Exclude<WorkspaceRole, 'Owner'>>('Agent');
  const [error, setError] = useState<string | null>(null);
  const [workspaceName, setWorkspaceName] = useState('');
  const [workspaceIndustry, setWorkspaceIndustry] = useState('');
  const [workspaceCountry, setWorkspaceCountry] = useState('');
  const [savingWorkspace, setSavingWorkspace] = useState(false);
  const [workspaceNotice, setWorkspaceNotice] = useState('');

  useEffect(() => {
    setWorkspaceName(activeWorkspace?.name || '');
    setWorkspaceIndustry(activeWorkspace?.industry || '');
    setWorkspaceCountry(activeWorkspace?.country || '');
    setWorkspaceNotice('');
  }, [activeWorkspace?.id, activeWorkspace?.name, activeWorkspace?.industry, activeWorkspace?.country]);

  if (!activeWorkspace) return null;
  const canManage = canManageWorkspaceSettings(activeRole);

  const saveWorkspace = async (event: React.FormEvent) => {
    event.preventDefault();
    const cleanName = workspaceName.trim();
    if (!cleanName || !canManage) return;
    setSavingWorkspace(true);
    setError(null);
    setWorkspaceNotice('');
    try {
      await updateWorkspaceDetails(activeWorkspace.id, {
        name: cleanName,
        slug: `${slugify(cleanName)}-${activeWorkspace.id.slice(-4)}`,
        industry: workspaceIndustry.trim(),
        country: workspaceCountry.trim().toUpperCase(),
      });
      await logWorkspaceAudit(activeWorkspace.id, 'workspace.updated', 'workspace', `Updated workspace details for ${cleanName}`, activeWorkspace.id);
      await refreshWorkspaces();
      setWorkspaceNotice('Workspace details saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Workspace details could not be saved.');
    } finally {
      setSavingWorkspace(false);
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const uid = memberUid.trim();
      await setDoc(doc(db, 'workspaces', activeWorkspace.id, 'members', uid), {
        uid,
        workspaceId: activeWorkspace.id,
        displayName: displayName.trim(),
        email: email.trim(),
        role,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await logWorkspaceAudit(activeWorkspace.id, 'member.added', 'member', `Added ${displayName.trim()} as ${role}`, uid);
      setMemberUid('');
      setDisplayName('');
      setEmail('');
      await refreshBundle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add member.');
    }
  };

  const handleRoleChange = async (uid: string, nextRole: Exclude<WorkspaceRole, 'Owner'>) => {
    await updateDoc(doc(db, 'workspaces', activeWorkspace.id, 'members', uid), {
      role: nextRole,
      updatedAt: serverTimestamp(),
    });
    await logWorkspaceAudit(activeWorkspace.id, 'member.role_updated', 'member', `Updated role to ${nextRole}`, uid);
    await refreshBundle();
  };

  const handleRemove = async (uid: string) => {
    await deleteDoc(doc(db, 'workspaces', activeWorkspace.id, 'members', uid));
    await logWorkspaceAudit(activeWorkspace.id, 'member.removed', 'member', `Removed member ${uid}`, uid);
    await refreshBundle();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">Workspace details</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">Update this workspace and manage its members, roles and WhatsApp connection setup.</p>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <form onSubmit={(event) => void saveWorkspace(event)} className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div><h2 className="text-sm font-semibold">Business details</h2><p className="mt-1 text-xs text-slate-500">These settings apply only to {activeWorkspace.name}.</p></div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <label className="text-xs font-medium sm:col-span-1">Workspace name<input required minLength={2} maxLength={100} value={workspaceName} onChange={(event) => setWorkspaceName(event.target.value)} disabled={!canManage} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 disabled:opacity-60" /></label>
          <label className="text-xs font-medium">Industry<input maxLength={80} value={workspaceIndustry} onChange={(event) => setWorkspaceIndustry(event.target.value)} disabled={!canManage} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 disabled:opacity-60" /></label>
          <label className="text-xs font-medium">Country code<input maxLength={2} value={workspaceCountry} onChange={(event) => setWorkspaceCountry(event.target.value.toUpperCase())} disabled={!canManage} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm uppercase dark:border-slate-700 dark:bg-slate-950 disabled:opacity-60" /></label>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {canManage && <button type="submit" disabled={savingWorkspace || !workspaceName.trim()} className="inline-flex items-center gap-2 rounded-lg bg-lime-400 px-4 py-2 text-xs font-semibold text-slate-950 disabled:opacity-50"><Check className="h-4 w-4" />{savingWorkspace ? 'Saving…' : 'Save details'}</button>}
          {workspaceNotice && <span role="status" className="text-xs text-emerald-700 dark:text-emerald-400">{workspaceNotice}</span>}
          {!canManage && <span className="text-xs text-slate-500">Only workspace administrators can edit details.</span>}
        </div>
      </form>

      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start gap-3"><span className="rounded-lg bg-lime-100 p-2 text-lime-800 dark:bg-lime-950/50 dark:text-lime-300"><Workflow className="h-4 w-4" /></span><div><h2 className="text-sm font-semibold">WhatsApp connection</h2><p className="mt-1 text-xs leading-5 text-slate-500">Connect this business to WhatsApp Cloud API. The guided setup is being prepared for Meta review approval.</p></div></div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800"><div className="flex items-center justify-between gap-2"><h3 className="text-xs font-semibold">Guided Meta setup</h3><span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-1 text-[10px] font-bold uppercase text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"><Clock3 className="h-3 w-3" />Coming soon</span></div><p className="mt-2 text-xs leading-5 text-slate-500">A step-by-step connection will let an authorized business admin select or register a WhatsApp number securely.</p><button type="button" disabled className="mt-3 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold opacity-50 dark:border-slate-700">Connect with Meta</button></div>
          <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800"><div className="flex items-center justify-between gap-2"><h3 className="text-xs font-semibold">Manual setup</h3><span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-1 text-[10px] font-bold uppercase text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"><Clock3 className="h-3 w-3" />Coming soon</span></div><p className="mt-2 text-xs leading-5 text-slate-500">Manual business asset configuration will be available here after the setup flow is finalized.</p><button type="button" disabled className="mt-3 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold opacity-50 dark:border-slate-700">Set up manually</button></div>
        </div>
        <p className="mt-3 text-[11px] text-slate-500">External onboarding and Embedded Signup are not enabled.</p>
      </section>

      <div>
        <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-50">Workspace members</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400">Manage who can use this workspace and assign a workspace-level role.</p>
      </div>

      {canManage && (
        <form
          onSubmit={handleAddMember}
          className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 grid sm:grid-cols-5 gap-3 items-end"
        >
          <div>
            <label className="block text-xs font-medium mb-1">Firebase UID</label>
            <input
              type="text"
              required
              value={memberUid}
              onChange={(e) => setMemberUid(e.target.value)}
              placeholder="uid_..."
              className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Display Name</label>
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Nomsa Dlamini"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="nomsa@company.com"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Role</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as Exclude<WorkspaceRole, 'Owner'>)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="Administrator">Administrator</option>
              <option value="Developer">Developer</option>
              <option value="Agent">Agent</option>
              <option value="Viewer">Viewer</option>
            </select>
          </div>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300"
          >
            <Plus className="w-4 h-4" /> Add Member
          </button>
        </form>
      )}

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold flex items-center gap-2">
          <Users className="w-4 h-4 text-emerald-700 dark:text-lime-400" />
          Workspace Directory ({bundle.members.length})
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
          {bundle.members.map((m) => (
            <div key={m.uid} className="px-5 py-3.5 flex items-center justify-between gap-4">
              <div>
                <div className="font-medium text-slate-900 dark:text-slate-100">{m.displayName}</div>
                <div className="text-slate-500 font-mono">
                  {m.email || '—'} · {m.uid}
                </div>
              </div>
              <div className="flex items-center gap-3">
                {m.role === 'Owner' || !canManage ? (
                  <span className="font-semibold text-emerald-700 dark:text-lime-400">{m.role}</span>
                ) : (
                  <>
                    <select
                      value={m.role}
                      onChange={(e) => handleRoleChange(m.uid, e.target.value as Exclude<WorkspaceRole, 'Owner'>)}
                      className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="Administrator">Administrator</option>
                      <option value="Developer">Developer</option>
                      <option value="Agent">Agent</option>
                      <option value="Viewer">Viewer</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => handleRemove(m.uid)}
                      className="text-red-600 hover:text-red-700"
                      aria-label={`Remove ${m.displayName}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
