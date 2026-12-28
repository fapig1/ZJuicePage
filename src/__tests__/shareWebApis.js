// jsdom lacks SubtleCrypto and Blob.arrayBuffer.
import { webcrypto } from 'node:crypto'
import { Blob } from 'node:buffer'
import { vi } from 'vitest'

vi.stubGlobal('crypto', webcrypto)
vi.stubGlobal('Blob', Blob)
