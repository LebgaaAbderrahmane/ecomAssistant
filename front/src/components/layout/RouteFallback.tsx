export function RouteFallback() {
  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas" aria-busy="true" aria-live="polite">
      <div className="flex shrink-0 items-center gap-3 px-4 py-3 sm:px-6">
        <div className="h-6 w-44 animate-pulse rounded-btn bg-surface-sunken" />
      </div>
      <div className="min-h-0 flex-1 px-3 pb-3 sm:px-6 sm:pb-4">
        <div className="min-h-full space-y-6 rounded-panel border border-tabs-active bg-surface p-4 lg:p-5">
          <div className="h-4 w-56 animate-pulse rounded-btn bg-surface-sunken" />
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="h-24 animate-pulse rounded-card bg-surface-sunken" />
            ))}
          </div>
          <div className="h-64 animate-pulse rounded-card bg-surface-sunken" />
        </div>
      </div>
    </div>
  )
}
