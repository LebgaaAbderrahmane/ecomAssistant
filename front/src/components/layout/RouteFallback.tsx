export function RouteFallback() {
  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-hidden pe-3 pb-3 sm:pe-6 sm:pb-4"
      aria-busy="true"
      aria-live="polite"
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-panel border border-tabs-active bg-surface">
        <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4 lg:p-5">
          <div className="space-y-6">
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
    </div>
  )
}
