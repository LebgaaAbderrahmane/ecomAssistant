export function SettingsHeader({ title, description }: { title: string; description?: string }) {
  return (
    <div>
      <h2 className="text-2xl font-bold text-ink">{title}</h2>
      {description && <p className="mt-1 text-sm text-ink-muted">{description}</p>}
    </div>
  )
}
