export type ThemeMode = 'light' | 'clean' | 'nord' | 'dark'
export type FontMode = 'sans' | 'serif'
export type EditorFontSize = 'sm' | 'md' | 'lg'
export type EditorLineHeight = 'compact' | 'normal' | 'relaxed'
export type EditorContentWidth = 'narrow' | 'normal' | 'wide'

export interface TypographySettings {
  font: FontMode
  fontSize: EditorFontSize
  lineHeight: EditorLineHeight
  contentWidth: EditorContentWidth
}
export type ViewMode = 'live' | 'preview'
export const normalizeViewMode = (value: unknown): ViewMode => value === 'preview' ? 'preview' : 'live'
export const toggleViewMode = (mode: ViewMode): ViewMode => mode === 'live' ? 'preview' : 'live'
export type SidebarFilter = 'all' | 'pinned' | 'trash'
export type SyncStatus = 'synced' | 'pending' | 'error'

export interface HeadingItem {
  id: string
  level: number
  text: string
  line: number
}

export interface Note {
  id: string
  title: string
  content: string
  folder: string
  tags: string[]
  isPinned: boolean
  isDeleted: boolean
  createdAt: string
  updatedAt: string
  localRevision: number
  serverVersion: number | null
  serverUpdatedAt: string | null
  ownerId: string | null
  isSeed?: boolean
  syncStatus: SyncStatus
  lastSyncedAt: string | null
}

export interface RemoteNoteRow {
  id: string
  user_id: string
  title: string
  content: string
  folder?: string
  tags: string[]
  is_pinned: boolean
  is_deleted: boolean
  version: number
  created_at: string
  updated_at: string
}

export interface ImageDimensions {
  width?: number
  height?: number
  naturalWidth?: number
  naturalHeight?: number
}

export interface LocalImageRecord extends ImageDimensions {
  id: string
  blob: Blob
  mimeType: string
  fileName: string
  createdAt: string
  uploadedPath?: string
}

export interface CachedImageRecord extends ImageDimensions {
  path: string
  blob: Blob
  mimeType: string
  cachedAt: string
  sizeBytes: number
}

export interface PendingHardDelete {
  expectedServerVersion?: number | null
  id: string
  ownerId: string
  deletedAt: string
  candidateImagePaths: string[]
}

export type SyncConnectionState =
  | 'local'
  | 'syncing'
  | 'retrying'
  | 'synced'
  | 'offline'
  | 'expired'
  | 'error'

export interface SyncStatusSummary {
  mode: 'local' | 'cloud'
  state: SyncConnectionState
  pendingCount: number
  lastSyncedAt: string | null
  errorMessage?: string
  userEmail?: string | null
  userId?: string | null
}

export interface SupabaseConfig {
  url: string
  anonKey: string
}

export interface ToastMessage {
  id: string
  type: 'info' | 'success' | 'warning' | 'error'
  text: string
}

export interface AccountSwitchConflict {
  previousOwnerId: string
  newUserId: string
  newUserEmail: string | null
  pendingNotesCount: number
  pendingDeletesCount: number
}

export interface SharedNoteSnapshot {
  mode: 'cloud' | 'local'
  shareToken?: string
  title: string
  content: string
  tags: string[]
  authorLabel: string
  forkCount?: number
  createdAt: string
  updatedAt: string
}

export interface OwnedShareRecord {
  id: string
  shareToken: string
  sourceNoteId: string
  title: string
  content: string
  tags: string[]
  authorLabel: string
  sharedImagePaths: string[]
  isActive: boolean
  forkCount: number
  createdAt: string
  updatedAt: string
}
