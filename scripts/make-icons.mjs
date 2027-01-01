// Renders design/icon.svg to every size the phone and Windows need. Needs Playwright's Chromium.
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
const { chromium } = createRequire(import.meta.url)('playwright')
const svg = readFileSync('design/icon.svg', 'utf8')
const browser = await chromium.launch()
const page = await browser.newPage()
async function png(size, radius) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<style>*{margin:0}body{background:transparent}svg{display:block;width:${size}px;height:${size}px;border-radius:${radius * size}px}</style>${svg}`)
  return page.screenshot({ omitBackground: true })
}
for (const [name, size] of [['icon-192', 192], ['icon-512', 512], ['apple-touch-icon', 180]]) writeFileSync(`public/icons/${name}.png`, await png(size, 0))
writeFileSync('build/icon.png', await png(512, 0.22))
const sizes = [16, 24, 32, 48, 64, 128, 256]
const images = []
for (const s of sizes) images.push(await png(s, 0.22))
const head = Buffer.alloc(6 + 16 * sizes.length)
head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4)
let at = head.length
images.forEach((b, i) => {
  const o = 6 + 16 * i
  head[o] = head[o + 1] = sizes[i] === 256 ? 0 : sizes[i]
  head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(b.length, o + 8); head.writeUInt32LE(at, o + 12)
  at += b.length
})
writeFileSync('build/icon.ico', Buffer.concat([head, ...images]))
await browser.close()
