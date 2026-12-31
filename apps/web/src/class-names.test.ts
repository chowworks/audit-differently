/**
 * Ad blockers hide elements by class name, and their lists are full of names that start with `ad-` (#272). The app's
 * own prefix is `aud-`; one `ad-` class can blank a page for anyone with a blocker, with nothing in the console.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'

/** Keys already saved in people's browsers, never a class: renaming them would lose what they hold. */
const STORAGE_KEYS = ['ad-last-workspace', 'ad-shared:']

it('names no class ad-, which ad blockers hide', () => {
  const found = readdirSync(__dirname, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.(tsx?|css)$/.test(f) && f !== 'class-names.test.ts')
    .flatMap((f) =>
      (readFileSync(resolve(__dirname, f), 'utf8').match(/(?<![\w-])ad-[a-z][\w-]*:?/g) ?? [])
        .filter((name) => !STORAGE_KEYS.includes(name))
        .map((name) => `${f}: ${name}`)
    )
  expect(found).toEqual([])
})
