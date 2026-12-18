import type { ReactNode } from 'react'
import { Card } from '../../components/primitives/index.js'

export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-8 text-ink sm:py-12">
      <main className="w-full max-w-[420px]">
        <div className="mb-6 flex flex-col items-center gap-2">
          <img src="/ecomAssistantLogo.svg" alt="" className="size-11" aria-hidden />
          <span className="text-lg font-semibold tracking-tight text-ink">EcomAssistant</span>
        </div>
        <Card className="rounded-panel p-6 shadow-pop sm:p-8">{children}</Card>
      </main>
    </div>
  )
}
