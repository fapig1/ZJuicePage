export type Volume = {
  kind: 'glued'
  folder: string
  chapterId?: string
  scrollTop?: number
  offset?: number
}
export type Destination = Volume | { kind: 'note'; noteId: string; scrollTop?: number }
export class NavHistory {
  entries: Destination[] = []
  index = -1
  get current() {
    return this.entries[this.index]
  }
  visit(d: Destination) {
    const c = this.current
    if (
      d.kind === 'note'
        ? c?.kind === 'note' && c.noteId === d.noteId
        : c?.kind === 'glued' && c.folder === d.folder
    )
      return
    this.entries.splice(this.index + 1, Infinity, d)
    if (this.entries.length > 50) this.entries.shift()
    this.index = this.entries.length - 1
  }
  find(dir: number, valid: (d: Destination) => boolean) {
    for (let i = this.index + dir; this.entries[i]; i += dir) if (valid(this.entries[i])) return i
    return -1
  }
}
export function cycle(ids: string[], id: string | null, dir: number) {
  return ids[(ids.indexOf(id ?? '') + dir + ids.length) % ids.length]
}
