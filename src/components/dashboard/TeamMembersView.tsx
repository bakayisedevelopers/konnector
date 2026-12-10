import React, { useState } from 'react';
import { Plus, Trash2, Users } from 'lucide-react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { useApp } from '../../contexts/AppContext.tsx';
import { db } from '../../lib/firebase.ts';
import { logWorkspaceAudit } from '../../lib/firestoreService.ts';
import { canManageWorkspaceSettings } from '../../shared/constants.ts';
import type { WorkspaceRole } from '../../shared/types.ts';

export function TeamMembersView() {
  const { activeWorkspace, activeRole, bundle, refreshBundle } = useApp();
  const [memberUid, setMemberUid] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Exclude<WorkspaceRole, 'Owner'>>('Agent');
  const [error, setError] = useState<string | null>(null);

  if (!activeWorkspace) return null;
  const canManage = canManageWorkspaceSettings(activeRole);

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
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          Team Members &amp; Role-Based Access
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Enforced at both Firestore Security Rules and backend API layers: Owner, Administrator, Developer, Agent, and Viewer.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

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
