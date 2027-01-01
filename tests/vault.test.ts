import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { Vault } from '../electron/vault'

let base: string, folder: string, vault: Vault
const photo = (s: string) => new TextEncoder().encode(s)
const slip = (id: string, invoice_number = '0088', version = 1, page = 1) => ({ id, invoice_number, version, page, taken_at: '2027-01-05T10:00:00Z' })
const files = async () => (await readdir(folder)).sort()
const read = (f: string) => readFile(join(folder, f), 'utf8')
const make = async () => { const v = new Vault(join(base, 'ledger.json'), (p) => rm(p)); await v.open(); return v }

beforeEach(async () => { base = await mkdtemp(join(tmpdir(), 'slipdrop-')); folder = join(base, 'Receipts'); vault = await make() })
afterEach(() => rm(base, { recursive: true, force: true }))

test('asks for the photo once, then knows it has it, also after a restart', async () => {
  expect(await vault.save(folder, false, slip('a'))).toEqual({ status: 'need-photo' })
  expect(await vault.save(folder, false, slip('a'), photo('one'))).toMatchObject({ status: 'saved', fresh: true })
  vault = await make()
  expect(await vault.save(folder, false, slip('a'))).toMatchObject({ status: 'saved', fresh: false })
  expect(await files()).toEqual(['0088.jpg'])
})

test('a new number renames the file, a new photo replaces it', async () => {
  await vault.save(folder, false, slip('a'), photo('one'))
  await vault.save(folder, false, slip('a', '0091'))
  expect(await files()).toEqual(['0091.jpg'])
  await vault.save(folder, false, slip('a', '0091', 2), photo('two'))
  expect(await files()).toEqual(['0091.jpg'])
  expect(await read('0091.jpg')).toBe('two')
})

test('never overwrites a file it did not make', async () => {
  await vault.save(folder, false, slip('x', 'first'), photo('x'))
  await writeFile(join(folder, '0088.jpg'), 'mine')
  await vault.save(folder, false, slip('a'), photo('one'))
  expect(await read('0088.jpg')).toBe('mine')
  expect(await read('0088 copy.jpg')).toBe('one')
  expect(await vault.save(folder, false, slip('a'))).toMatchObject({ status: 'saved', fresh: false })
})

test('sorts into a folder per day and survives many at once', async () => {
  await Promise.all(Array.from({ length: 12 }, (_, i) => vault.save(folder, true, slip(`r${i}`, String(100 + i)), photo(String(i)))))
  const [day] = await files()
  expect(day).toMatch(/^2027-01-0[456]$/)
  expect((await readdir(join(folder, day))).length).toBe(12)
})

test('says so when there is no folder', async () => {
  expect(await vault.save(null, false, slip('a'), photo('one'))).toEqual({ status: 'no-folder' })
})
