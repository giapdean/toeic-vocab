import type { Settings, Word } from './types'
import type { MediaCtx } from './exercises'
import type { OverrideRow } from './db'

let sharedAudio: HTMLAudioElement | null = null

/**
 * Play an audio file relative to `/audio/` (or full URL/path).
 * Uses a single shared HTMLAudioElement so iOS/mobile user-gesture playback stays reliable.
 */
export function playAudio(relPath?: string): Promise<void> {
  if (!relPath || typeof Audio === 'undefined') return Promise.resolve()
  const src = relPath.startsWith('http') || relPath.startsWith('/') ? relPath : `${import.meta.env.BASE_URL}audio/${relPath}`
  if (!sharedAudio) sharedAudio = new Audio()
  sharedAudio.pause()
  sharedAudio.currentTime = 0
  sharedAudio.src = src
  return sharedAudio.play().catch(() => {
    // Ignore autoplay-policy rejections when browser blocks unprompted audio
  })
}

export function stopAudio(): void {
  if (sharedAudio) {
    sharedAudio.pause()
    sharedAudio.currentTime = 0
  }
}

export function hiResImage(url?: string, width = 1200): string | undefined {
  if (!url) return undefined
  if (url.includes('images.pexels.com/photos/')) {
    return `${url.split('?')[0]}?auto=compress&cs=tinysrgb&w=${width}`
  }
  return url
}

export function createMediaCtx(
  overrides: Map<string, OverrideRow>,
  settings: Settings,
): MediaCtx {
  return {
    imageOf(w: Word): string | undefined {
      const ov = overrides.get(w.id)
      if (ov?.imageUrl) return hiResImage(ov.imageUrl)
      return hiResImage(w.images[0]?.url)
    },
    audioOf(w: Word, kind: 'word' | 'ex1' | 'ex2'): string | undefined {
      if (kind === 'ex1') return w.audio?.ex1
      if (kind === 'ex2') return w.audio?.ex2
      if (settings.voice === 'f') return w.audio?.word_f ?? w.audio?.word_m
      if (settings.voice === 'm') return w.audio?.word_m ?? w.audio?.word_f
      // 'both': alternate deterministically by rank or pick female/male
      return w.rank % 2 === 0 ? (w.audio?.word_f ?? w.audio?.word_m) : (w.audio?.word_m ?? w.audio?.word_f)
    },
  }
}
