import fs from 'fs'
import path from 'path'

export function uploadsRoot(): string {
  const configured = process.env.UPLOADS_DIR?.trim()
  if (configured) return path.resolve(configured)
  if (fs.existsSync('/app/uploads')) return '/app/uploads'
  return path.resolve(process.cwd(), '../uploads')
}

export function mediaDir(): string {
  return path.join(uploadsRoot(), 'media')
}

export function ensureMediaDir(): string {
  const dir = mediaDir()
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function publicMediaUrl(filename: string): string {
  return `/uploads/media/${filename}`
}

export function resolveMediaPath(filePathOrUrl: string): string {
  const relative = filePathOrUrl.replace(/^\/?uploads\//, '').replace(/^\/+/, '')
  return path.join(uploadsRoot(), relative)
}
