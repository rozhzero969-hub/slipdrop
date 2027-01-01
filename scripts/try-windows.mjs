// Installs SlipDrop-Setup.exe like a person would, opens it and looks for the sign-in screen.
// Run by .github/workflows/windows-app.yml on Intel/AMD and on ARM before a version is published.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const fail = (why) => { console.log(`::error::${why}`); process.exit(1) }

execFileSync(process.argv[2], ['/S'], { stdio: 'inherit', timeout: 240_000 })
const exe = join(process.env.LOCALAPPDATA, 'Programs', 'slipdrop', 'SlipDrop.exe')
if (!existsSync(exe)) fail(`The installer didn't put SlipDrop at ${exe}`)

const bytes = readFileSync(exe)
const made = { 0x8664: 'x64', 0xaa64: 'arm64' }[bytes.readUInt16LE(bytes.readUInt32LE(60) + 4)]
if (made !== process.arch) fail(`Installed the ${made} app on a ${process.arch} PC`)

const data = mkdtempSync(join(tmpdir(), 'slipdrop-'))
const app = spawn(exe, ['--remote-debugging-port=9333'], { env: { ...process.env, SLIPDROP_DATA: data }, stdio: 'ignore' })
let gone
app.on('error', (e) => { gone = e.message })
app.on('exit', (code) => { gone = `it closed with code ${code}` })

let text = ''
for (let i = 0; i < 60 && !gone && !text.includes('Sign in'); i++) {
  await wait(1000)
  const pages = await fetch('http://127.0.0.1:9333/json').then((r) => r.json()).catch(() => [])
  const page = pages.find((p) => p.type === 'page')
  if (!page) continue
  text = await new Promise((done) => {
    const ws = new WebSocket(page.webSocketDebuggerUrl)
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: 'document.body.innerText' } }))
    ws.onmessage = (m) => { done(JSON.parse(m.data).result?.result?.value ?? ''); ws.close() }
    ws.onerror = () => done('')
    setTimeout(() => done(''), 5000)
  })
}
if (gone) fail(`SlipDrop didn't stay open: ${gone}`)
if (!text.includes('Sign in')) fail(`SlipDrop opened without its sign-in screen: ${JSON.stringify(text)}`)
if (!existsSync(join(data, 'settings.json'))) fail("SlipDrop didn't get as far as its settings")
console.log(`::notice::Installed and opened the ${made} app. It shows: ${JSON.stringify(text)}`)
app.kill()
process.exit(0)
