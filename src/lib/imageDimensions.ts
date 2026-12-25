import type { ImageDimensions } from '../types/note'

export async function measureImage(blob: Blob): Promise<ImageDimensions> {
  if (typeof createImageBitmap !== 'function') return {}
  try {
    const bitmap = await createImageBitmap(blob)
    const { width, height } = bitmap
    bitmap.close()
    return { width, height, naturalWidth: width, naturalHeight: height }
  } catch {
    return {}
  }
}

export function dimensionsOf({ width, height, naturalWidth, naturalHeight }: ImageDimensions) {
  return { width, height, naturalWidth, naturalHeight }
}
