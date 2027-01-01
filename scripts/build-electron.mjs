// Bundles the Windows shell. The page itself is built by `vite build --mode desktop`.
import { build } from 'esbuild'
import { cpSync } from 'node:fs'
import { loadEnv } from 'vite'

const url = loadEnv('desktop', process.cwd(), 'VITE_').VITE_SUPABASE_URL
if (!url) throw new Error('VITE_SUPABASE_URL is not set')
const { origin } = new URL(url)

await build({
  entryPoints: { main: 'electron/main.ts', preload: 'electron/preload.ts' },
  outdir: 'dist-electron', outExtension: { '.js': '.cjs' },
  bundle: true, platform: 'node', target: 'node22', format: 'cjs', minify: true,
  external: ['electron'],
  define: { __API_ORIGINS__: JSON.stringify(`${origin} ${origin.replace(/^http/, 'ws')}`) },
})
for (const f of ['icon.png', 'icon.ico']) cpSync(`build/${f}`, `dist-electron/${f}`)
