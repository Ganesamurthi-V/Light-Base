'use client'
import { useParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { API_URL } from '@/lib/api'
import { useAuthStore } from '@/lib/authStore'
import { Users, Trash2, ShieldCheck } from 'lucide-react'

interface AuthUser {
  id: string
  email: string
  role: string
  confirmed_at: string | null
  created_at: string
  updated_at: string
  user_metadata: Record<string, unknown>
}

export default function AuthPage() {
  const { projectId } = useParams<{ projectId: string }>()
  const { token } = useAuthStore()
  const [users, setUsers] = useState<AuthUser[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => { fetchUsers() }, [projectId])

  async function fetchUsers() {
    try {
      const res = await fetch(
        `${API_URL}/platform/projects/${projectId}/auth-users`,
        { headers: { Authorization: `Bearer ${token}` } }
      )
      if (res.ok) setUsers(await res.json())
    } finally {
      setLoading(false)
    }
  }

  async function deleteUser(userId: string) {
    if (!confirm('Delete this user?')) return
    await fetch(`${API_URL}/platform/projects/${projectId}/auth-users/${userId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    })
    setUsers(prev => prev.filter(u => u.id !== userId))
  }

  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-lg font-semibold text-white flex items-center gap-2">
            <Users size={18} className="text-brand-400" /> Authentication
          </h1>
          <p className="text-sm text-neutral-400 mt-0.5">Manage users for this project</p>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-4 mb-6">
        {[
          { label: 'Total users', value: users.length },
          { label: 'Confirmed', value: users.filter(u => u.confirmed_at).length },
          { label: 'This week', value: users.filter(u => new Date(u.created_at) > new Date(Date.now() - 7*86400000)).length },
        ].map(({ label, value }) => (
          <div key={label} className="card p-4">
            <p className="text-xs text-neutral-500 mb-1">{label}</p>
            <p className="text-2xl font-semibold text-white">{value}</p>
          </div>
        ))}
      </div>

      {/* Users table */}
      <div className="card overflow-hidden">
        <div className="px-5 py-3 border-b border-neutral-800 flex items-center justify-between">
          <span className="text-sm font-medium text-neutral-300">Users</span>
        </div>
        {loading ? (
          <div className="p-8 text-center text-neutral-500 text-sm">Loading…</div>
        ) : users.length === 0 ? (
          <div className="p-8 text-center text-neutral-500 text-sm">
            No users yet. Users will appear here when they sign up through your app.
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-neutral-800">
                {['Email', 'Role', 'Status', 'Created', ''].map(h => (
                  <th key={h} className="px-5 py-3 text-left text-xs font-medium text-neutral-500">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {users.map(u => (
                <tr key={u.id} className="border-b border-neutral-800/50 hover:bg-neutral-900/40">
                  <td className="px-5 py-3 text-neutral-200">{u.email}</td>
                  <td className="px-5 py-3">
                    <span className="badge-gray">{u.role}</span>
                  </td>
                  <td className="px-5 py-3">
                    {u.confirmed_at
                      ? <span className="badge-green flex items-center gap-1 w-fit"><ShieldCheck size={10}/> Confirmed</span>
                      : <span className="badge-amber">Pending</span>
                    }
                  </td>
                  <td className="px-5 py-3 text-neutral-500 text-xs">
                    {new Date(u.created_at).toLocaleDateString()}
                  </td>
                  <td className="px-5 py-3">
                    <button
                      onClick={() => deleteUser(u.id)}
                      className="p-1.5 rounded hover:bg-red-900/30 text-neutral-600 hover:text-red-400 transition-colors"
                    >
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
