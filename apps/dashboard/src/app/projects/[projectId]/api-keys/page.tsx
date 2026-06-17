'use client'
import { useParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { projectsApi, type Project } from '@/lib/api'
import { Key, Copy, RefreshCw, Eye, EyeOff, Check } from 'lucide-react'

export default function ApiKeysPage() {
  const { projectId } = useParams<{ projectId: string }>()
  const [project, setProject] = useState<Project | null>(null)
  const [rotating, setRotating] = useState(false)
  const [showService, setShowService] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)

  useEffect(() => {
    projectsApi.get(projectId).then(setProject)
  }, [projectId])

  async function rotateKeys() {
    if (!confirm('Rotate API keys? All existing keys will stop working immediately.')) return
    setRotating(true)
    try {
      setProject(await projectsApi.rotateKeys(projectId))
    } finally {
      setRotating(false)
    }
  }

  function copy(text: string, id: string) {
    navigator.clipboard.writeText(text)
    setCopied(id)
    setTimeout(() => setCopied(null), 2000)
  }

  const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001'
  const projectUrl = `${API_URL}/v1/projects/${projectId}`

  return (
    <div className="p-6 max-w-3xl">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-lg font-semibold text-white flex items-center gap-2">
            <Key size={18} className="text-brand-400" /> API Keys
          </h1>
          <p className="text-sm text-neutral-400 mt-0.5">Use these to connect your app to this project</p>
        </div>
        <button className="btn-secondary text-xs" onClick={rotateKeys} disabled={rotating}>
          <RefreshCw size={13} className={rotating ? 'animate-spin' : ''} />
          Rotate keys
        </button>
      </div>

      <div className="space-y-4">
        {/* Project URL */}
        <KeyCard
          label="Project URL"
          description="The base URL for all API calls"
          value={projectUrl}
          id="url"
          copied={copied}
          onCopy={copy}
          mono
        />

        {/* Anon key */}
        <KeyCard
          label="Anon / Public key"
          description="Safe to use in browser clients. Respects Row Level Security policies."
          value={project?.anon_key ?? ''}
          id="anon"
          copied={copied}
          onCopy={copy}
          badge="anon"
          mono
        />

        {/* Service role key */}
        <div className="card p-5">
          <div className="flex items-start justify-between mb-3">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <span className="text-sm font-medium text-white">Service Role key</span>
                <span className="badge-red text-[10px]">secret</span>
              </div>
              <p className="text-xs text-neutral-500">
                Bypasses RLS. Never expose in client-side code. Use only in server environments.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex-1 bg-neutral-800 border border-neutral-700 rounded-md px-3 py-2 font-mono text-xs text-neutral-300 truncate">
              {showService ? project?.service_role_key ?? '' : '•'.repeat(64)}
            </div>
            <button
              className="btn-secondary p-2"
              onClick={() => setShowService(v => !v)}
              title={showService ? 'Hide' : 'Reveal'}
            >
              {showService ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
            <button
              className="btn-secondary p-2"
              onClick={() => copy(project?.service_role_key ?? '', 'service')}
              title="Copy"
            >
              {copied === 'service' ? <Check size={14} className="text-brand-400" /> : <Copy size={14} />}
            </button>
          </div>
        </div>

        {/* Quick start */}
        <div className="card p-5">
          <p className="text-xs font-medium text-neutral-400 mb-3">Quick start</p>
          <pre className="text-xs font-mono text-neutral-300 bg-neutral-800 rounded-md p-4 overflow-x-auto">{`import { createClient } from '@supabase-lite/sdk'

const sl = createClient('${projectUrl}', '${project?.anon_key ?? '<anon_key>'}', {
  projectId: '${projectId}'
})

// Query your data
const { data, error } = await sl.from('todos').select('*').eq('done', false)

// Auth
await sl.auth.signInWithPassword('user@example.com', 'password')`}
          </pre>
        </div>
      </div>
    </div>
  )
}

function KeyCard({
  label, description, value, id, copied, onCopy, badge, mono
}: {
  label: string
  description: string
  value: string
  id: string
  copied: string | null
  onCopy: (v: string, id: string) => void
  badge?: string
  mono?: boolean
}) {
  return (
    <div className="card p-5">
      <div className="flex items-center gap-2 mb-1">
        <span className="text-sm font-medium text-white">{label}</span>
        {badge && <span className="badge-gray text-[10px]">{badge}</span>}
      </div>
      <p className="text-xs text-neutral-500 mb-3">{description}</p>
      <div className="flex items-center gap-2">
        <div className={`flex-1 bg-neutral-800 border border-neutral-700 rounded-md px-3 py-2 text-xs text-neutral-300 truncate ${mono ? 'font-mono' : ''}`}>
          {value}
        </div>
        <button className="btn-secondary p-2" onClick={() => onCopy(value, id)}>
          {copied === id ? <Check size={14} className="text-brand-400" /> : <Copy size={14} />}
        </button>
      </div>
    </div>
  )
}
