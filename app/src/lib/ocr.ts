import { createWorker, type ImageLike, type Worker } from 'tesseract.js'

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
  onProgress?: (pct: number) => void,
): Promise<string> {
  progressListener = onProgress ?? null
  try {
    const worker = await getWorker()
    const res = await worker.recognize(source)
    return res.data.text
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  } finally {
    progressListener = null
  }
}
