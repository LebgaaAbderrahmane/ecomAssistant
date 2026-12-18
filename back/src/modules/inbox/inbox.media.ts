import crypto from 'crypto'
import fs from 'fs/promises'
import path from 'path'
import { ensureMediaDir, publicMediaUrl } from '../../lib/uploads'

export const MAX_INBOX_IMAGE_BYTES = 5 * 1024 * 1024
export const MAX_INBOX_CAPTION_LENGTH = 1024
export const IMAGE_PLACEHOLDER = '[image message]'

export type InboxImageMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif'

const EXTENSIONS: Record<InboxImageMime, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

export class InboxMediaError extends Error {}

export function detectImageMime(buffer: Buffer): InboxImageMime | null {
  if (buffer.length < 12) return null
  if (
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return 'image/jpeg'
  }
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png'
  }
  if (buffer.subarray(0, 6).toString('ascii') === 'GIF87a' || buffer.subarray(0, 6).toString('ascii') === 'GIF89a') {
    return 'image/gif'
  }
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp'
  }
  return null
}

export function normalizeImageCaption(raw: unknown): string {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') throw new InboxMediaError('Caption must be text')
  const caption = raw.trim()
  if (caption.length > MAX_INBOX_CAPTION_LENGTH) {
    throw new InboxMediaError(`Caption must be at most ${MAX_INBOX_CAPTION_LENGTH} characters`)
  }
  return caption
}

export function imageCaptionFromContent(content: string): string {
  const text = content.trim()
  return text === IMAGE_PLACEHOLDER ? '' : text
}

export async function saveInboxImage(buffer: Buffer) {
  if (!buffer.length) throw new InboxMediaError('Image is required')
  if (buffer.length > MAX_INBOX_IMAGE_BYTES) {
    throw new InboxMediaError('Image is too large')
  }
  const mimeType = detectImageMime(buffer)
  if (!mimeType) throw new InboxMediaError('Unsupported image format')
  const filename = `out-${crypto.randomUUID()}.${EXTENSIONS[mimeType]}`
  const dir = ensureMediaDir()
  await fs.writeFile(path.join(dir, filename), buffer)
  const mediaUrl = publicMediaUrl(filename)
  return { filename, filePath: mediaUrl, mediaUrl, mimeType }
}
