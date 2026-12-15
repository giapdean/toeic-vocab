import { createWorker, type ImageLike, type Worker } from 'tesseract.js'
import { extractSentence } from './dictionary'

export interface WordBox {
  text: string
  leftPct: number
  topPct: number
  widthPct: number
  heightPct: number
  context: string
}

let workerPromise: Promise<Worker> | null = null
let progressListener: ((pct: number) => void) | null = null

async function getWorker(): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = createWorker('eng', 1, {
      logger: (m) => {
        if (m.status === 'recognizing text' && typeof m.progress === 'number' && progressListener) {
          progressListener(Math.round(m.progress * 100))
        }
      },
    })
  }
  return workerPromise
}

export async function recognizeImage(
  source: ImageLike,
  imgWidth: number,
  imgHeight: number,
  onProgress?: (pct: number) => void,
): Promise<{ text: string; boxes: WordBox[] }> {
  progressListener = onProgress ?? null
  try {
    const worker = await getWorker()
    const res = await worker.recognize(source, {}, { blocks: true })
    const boxes: WordBox[] = []

    if (imgWidth > 0 && imgHeight > 0 && res.data.blocks) {
      for (const block of res.data.blocks) {
        for (const para of block.paragraphs ?? []) {
          const paraCtx = (para.text || '').replace(/\s+/g, ' ').trim()
          let cursor = 0
          for (const line of para.lines ?? []) {
            const lineCtx = (line.text || paraCtx).replace(/\s+/g, ' ').trim()
            for (const w of line.words ?? []) {
              const raw = (w.text || '').trim()
              if (!/[A-Za-z]{2,}/.test(raw)) continue
              const { x0, y0, x1, y1 } = w.bbox
              if (x1 <= x0 || y1 <= y0) continue
              const hitPos = paraCtx ? paraCtx.indexOf(raw, cursor) : -1
              if (hitPos >= 0) cursor = hitPos + raw.length
              const context = hitPos >= 0 ? extractSentence(paraCtx, hitPos) : extractSentence(lineCtx, Math.max(0, lineCtx.indexOf(raw)))
              boxes.push({
                text: raw,
                leftPct: (x0 / imgWidth) * 100,
                topPct: (y0 / imgHeight) * 100,
                widthPct: ((x1 - x0) / imgWidth) * 100,
                heightPct: ((y1 - y0) / imgHeight) * 100,
                context: context || lineCtx,
              })
            }
          }
        }
      }
    }

    const text = (res.data.text || '')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
    return { text, boxes }
  } finally {
    progressListener = null
  }
}
