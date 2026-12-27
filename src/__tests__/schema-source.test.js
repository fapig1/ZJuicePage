import { readFileSync } from 'node:fs'
import { it, expect } from 'vitest'
import { SCHEMA_SQL } from '../lib/supabase'
it('uses the exact checked-in SQL including whitespace', () => {
  expect(SCHEMA_SQL).toBe(readFileSync('supabase/schema.sql', 'utf8'))
  for (const name of [
    'public.notes',
    'public.shared_notes',
    'get_shared_note',
    'increment_shared_note_fork',
    'note-images',
    'shared-images',
  ])
    expect(SCHEMA_SQL).toContain(name)
})
