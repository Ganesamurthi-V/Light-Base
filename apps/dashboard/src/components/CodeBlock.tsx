'use client'
import { Check, Copy } from 'lucide-react'
import { useCopy } from './ui'

export function CodeBlock({ code, label }: { code: string; label?: string }) {
  const [copied, copy] = useCopy()
  return (
    <div className="border-2 border-black bg-black text-white">
      <div className="flex items-center justify-between px-3 h-8 border-b border-white/20">
        <span className="text-[10px] font-bold uppercase tracking-label text-white/60">{label}</span>
        <button className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-label hover:text-swiss-accent" onClick={() => copy(code)}>
          {copied ? <Check size={12} /> : <Copy size={12} />}{copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="p-4 overflow-x-auto text-[12px] leading-relaxed font-mono"><code>{code}</code></pre>
    </div>
  )
}
