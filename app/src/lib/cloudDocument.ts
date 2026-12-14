// One-shot, memory-only handoff from the private GitHub document list to Reader.
// Never put PDF bytes or credentials in progress backups or URLs.
let pending: File | null = null

export function queueCloudDocument(file: File): void {
  pending = file
}

export function takeCloudDocument(): File | null {
  const file = pending
  pending = null
  return file
}

export function clearCloudDocument(): void {
  pending = null
}
