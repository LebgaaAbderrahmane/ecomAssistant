import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  detectImageMime,
  imageCaptionFromContent,
  IMAGE_PLACEHOLDER,
  InboxMediaError,
  normalizeImageCaption,
  saveInboxImage,
} from '../inbox.media'

const png = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
])
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])
const gif = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(6)])
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')])

describe('inbox media helpers', () => {
  const previous = process.env.UPLOADS_DIR

  after(() => {
    if (previous === undefined) delete process.env.UPLOADS_DIR
    else process.env.UPLOADS_DIR = previous
  })

  it('detects supported image signatures', () => {
    assert.equal(detectImageMime(png), 'image/png')
    assert.equal(detectImageMime(jpeg), 'image/jpeg')
    assert.equal(detectImageMime(gif), 'image/gif')
    assert.equal(detectImageMime(webp), 'image/webp')
    assert.equal(detectImageMime(Buffer.from('not an image')), null)
  })

  it('normalizes captions and image placeholders', () => {
    assert.equal(normalizeImageCaption(undefined), '')
    assert.equal(normalizeImageCaption('  hello  '), 'hello')
    assert.throws(() => normalizeImageCaption('x'.repeat(1025)), InboxMediaError)
    assert.throws(() => normalizeImageCaption(123), InboxMediaError)
    assert.equal(imageCaptionFromContent(IMAGE_PLACEHOLDER), '')
    assert.equal(imageCaptionFromContent('Caption'), 'Caption')
  })

  it('saves validated images under the uploads root', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecom-inbox-'))
    process.env.UPLOADS_DIR = dir
    const stored = await saveInboxImage(png)
    assert.equal(stored.mimeType, 'image/png')
    assert.match(stored.mediaUrl, /^\/uploads\/media\/out-.+\.png$/)
    assert.equal(fs.existsSync(path.join(dir, 'media', stored.filename)), true)
    await assert.rejects(() => saveInboxImage(Buffer.from('bad')), InboxMediaError)
    fs.rmSync(dir, { recursive: true, force: true })
  })
})
