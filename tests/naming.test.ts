import { expect, test } from 'vitest'
import { cleanInvoice, fileNameFor, nextInvoice, receiptName } from '../src/lib/naming'

test('the invoice number becomes the file name', () => {
  expect(cleanInvoice('#0088')).toBe('0088')
  expect(cleanInvoice('  # 0088 ')).toBe('0088')
  expect(cleanInvoice('٠٠٨٨')).toBe('0088')
  expect(fileNameFor({ invoice_number: '0088', page: 1 })).toBe('0088.jpg')
  expect(fileNameFor({ invoice_number: '0088', page: 2 })).toBe('0088 (2).jpg')
  expect(receiptName({ invoice_number: '0088', page: null })).toBe('0088')
})

test('nothing typed can make a name Windows refuses or a path outside the folder', () => {
  for (const s of ['..\\..\\evil', '../../evil', 'a/b:c*d?"<>|', 'CON', 'x. ', '...', 'a'.repeat(300)]) {
    const clean = cleanInvoice(s)
    if (clean) expect(fileNameFor({ invoice_number: clean, page: 1 })).toMatch(/^(?!(con|prn|aux|nul)\.)[^\\/:*?"<>|]{1,60}\.jpg$/i)
  }
  expect(cleanInvoice('###')).toBe('')
})

test('suggests the next number', () => {
  expect(nextInvoice('0088')).toBe('0089')
  expect(nextInvoice('INV-099')).toBe('INV-100')
  expect(nextInvoice('ABC')).toBeNull()
})
