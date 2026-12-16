'use client'
import { Check, Copy } from 'lucide-react'
import { useCopy } from './ui'

export function CodeBlock({ code, label }: { code: string; label?: string }) {
  const [copied, copy] = useCopy()
  return (
    <div className="rounded-md border border-line bg-surface-2 text-fg overflow-hidden">
      <div className="flex items-center justify-between px-3 h-8 border-b border-line bg-surface">
        <span className="text-xs text-dim">{label}</span>
        <button className="flex items-center gap-1 text-xs text-dim hover:text-fg" onClick={() => copy(code)}>
          {copied ? <Check size={12} /> : <Copy size={12} />}{copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="p-4 overflow-x-auto text-xs leading-relaxed font-mono text-fg-light"><code>{code}</code></pre>
    </div>
  )
}
