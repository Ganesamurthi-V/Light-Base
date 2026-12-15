import type { Metadata } from 'next'
import './globals.css'
import { Toaster } from '@/components/Toaster'

export const metadata: Metadata = {
  title: 'Supabase Lite',
  description: 'Self-hosted open-source Backend-as-a-Service',
  icons: { icon: '/favicon.svg' },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <Toaster />
      </body>
    </html>
  )
}
