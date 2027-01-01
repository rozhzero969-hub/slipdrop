import { motion } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { hasTorch, openCamera, setTorch, shoot, type CameraProblem } from '../scan/camera'
import { dist } from '../scan/geometry'
import { sharpness, track, warmScanner } from '../scan/scanner'
import type { Found, Quad } from '../scan/types'
import { Icon, Spinner } from '../ui/icons'
import { spring, tick } from '../ui/kit'
import type { Job } from './PhoneApp'
import type { Shot } from './Review'

const HOLD = 700   // ms the receipt has to keep still before the photo takes itself
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
const pathOf = (q: Quad) => `M${q.map((p) => `${(p[0] * 1000).toFixed(1)} ${(p[1] * 1000).toFixed(1)}`).join('L')}Z`

const TROUBLE: Record<CameraProblem, [string, string]> = {
  denied: ['SlipDrop can’t use the camera', 'Open Settings on your iPhone, go to Apps, Safari, Camera and choose Allow. Then come back and try again.'],
  missing: ['No camera found', 'You can still pick a photo of the receipt from this device.'],
  busy: ['The camera didn’t start', 'Another app may be using it. Close that app, then try again.'],
}

export function Camera({ job, auto, onAuto, paused, onClose, onShot }: {
  job: Job; auto: boolean; onAuto: (v: boolean) => void; paused: boolean; onClose: () => void; onShot: (s: Shot) => void
}) {
  const video = useRef<HTMLVideoElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const outline = useRef<SVGPathElement>(null)
  const trace = useRef<SVGPathElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const firing = useRef(false)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const [hint, setHint] = useState('Point the camera at the receipt')
  const [problem, setProblem] = useState<CameraProblem | null>(null)
  const [torch, setTorchOn] = useState<boolean | null>(null)
  const [flash, setFlash] = useState(0)

  const open = useCallback(async () => {
    setProblem(null)
    try {
      const s = await openCamera()
      if (!video.current) { s.getTracks().forEach((t) => t.stop()); return }
      stream.current?.getTracks().forEach((t) => t.stop())
      stream.current = s
      video.current.srcObject = s
      await video.current.play().catch(() => {})
      setTorchOn(hasTorch(s) ? false : null)
    } catch (e) { setProblem((e as { problem?: CameraProblem }).problem ?? 'busy') }
  }, [])

  useEffect(() => {
    void open()
    // iOS stops the camera when the app goes to the background
    const back = () => { if (!document.hidden && stream.current?.getVideoTracks()[0]?.readyState === 'ended') void open() }
    document.addEventListener('visibilitychange', back)
    return () => { document.removeEventListener('visibilitychange', back); stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null }
  }, [open])

  const fire = useCallback(async () => {
    const v = video.current
    if (firing.current || !v?.videoWidth) return
    firing.current = true
    tick()
    try {
      const canvas = await shoot(v, sharpness)
      setFlash((n) => n + 1)
      if (stream.current && torch) { void setTorch(stream.current, false).catch(() => {}); setTorchOn(false) }
      onShot({ canvas, box: stage.current!.getBoundingClientRect() })
    } finally { firing.current = false }
  }, [onShot, torch])

  // ── follow the receipt ──
  useEffect(() => {
    if (paused || !size) return
    let on = true
    let target: Quad | null = null
    let shown: Quad | null = null
    let anchor: Quad | null = null
    let since = 0
    let held = 0
    let lost = 0
    let raf = 0
    let lastHint = ''
    let hintAt = 0
    const say = (t: string) => { const now = performance.now(); if (t !== lastHint && now - hintAt > 450) { lastHint = t; hintAt = now; setHint(t) } }

    let before = performance.now()
    const paint = (now: number) => {
      raf = requestAnimationFrame(paint)
      const k = 1 - Math.exp(-(now - before) / 55)
      before = now
      const a = outline.current, b = trace.current
      if (!a || !b) return
      if (!target) { a.style.opacity = b.style.opacity = '0'; shown = null; return }
      shown = shown ? (shown.map((p, i) => [p[0] + (target![i][0] - p[0]) * k, p[1] + (target![i][1] - p[1]) * k]) as Quad) : target
      const d = pathOf(shown)
      a.setAttribute('d', d)
      b.setAttribute('d', d)
      a.style.opacity = '1'
      b.style.opacity = held > 0 ? '1' : '0'
      b.style.strokeDashoffset = String(1 - held)
    }
    raf = requestAnimationFrame(paint)

    const follow = (f: Found | null, light: number) => {
      const now = performance.now()
      if (!f || f.score < 0.45) {
        anchor = null; held = 0
        if (++lost > 4) { target = null; say(light < 42 ? 'Too dark. Turn on the light' : 'Point the camera at the receipt') }
        return
      }
      lost = 0
      target = f.quad
      const cuts = f.cut.filter(Boolean).length
      const good = f.score > 0.78 && f.area > 0.09 && !cuts && light > 30
      if (!good) {
        anchor = null; held = 0
        say(light <= 30 ? 'Too dark. Turn on the light' : cuts ? 'Fit the whole receipt in the picture' : f.area <= 0.09 ? 'Move closer' : 'Hold your phone above the receipt')
        return
      }
      if (!anchor || anchor.some((p, i) => dist(p, f.quad[i]) > 0.02)) { anchor = f.quad; since = now; held = 0; say(auto ? 'Hold still' : 'Ready. Tap to take the photo'); return }
      if (!auto) { say('Ready. Tap to take the photo'); return }
      say('Hold still')
      held = Math.min(1, (now - since) / HOLD)
      if (held >= 1) { on = false; void fire() }
    }

    void (async () => {
      await warmScanner().catch(() => say('Tap to take the photo'))
      while (on) {
        const v = video.current
        if (!v || v.readyState < 2 || document.hidden) { await pause(120); continue }
        try { const { found, light } = await track(v); if (on) follow(found, light) }
        catch { await pause(600); await warmScanner().catch(() => {}) }
        await new Promise((r) => requestAnimationFrame(r))
      }
    })()
    return () => { on = false; cancelAnimationFrame(raf) }
  }, [paused, size, auto, fire])

  async function pick(f: File | undefined) {
    if (!f) return
    try {
      const b = await createImageBitmap(f, { imageOrientation: 'from-image' })
      const s = Math.min(1, 4032 / Math.max(b.width, b.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(b.width * s)
      canvas.height = Math.round(b.height * s)
      canvas.getContext('2d')!.drawImage(b, 0, 0, canvas.width, canvas.height)
      b.close()
      onShot({ canvas, box: null })
    } catch { setHint('That file isn’t a photo. Pick another one') }
    if (file.current) file.current.value = ''
  }

  const unit = size ? { w: size.w / Math.max(size.w, size.h), h: size.h / Math.max(size.w, size.h) } : null
  return (
    <motion.div className="camera" role="dialog" aria-label={`Photo for invoice ${job.invoice}`} initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={spring}>
      <div className="camera-top">
        <button className="dark-round" aria-label="Close camera" onClick={onClose}><Icon name="x" size={22} weight={2.3} /></button>
        <div className="camera-number num">{job.invoice}</div>
        {torch !== null
          ? <button className={`dark-round ${torch ? 'on' : ''}`} aria-label="Light" aria-pressed={torch} onClick={() => { const v = !torch; setTorchOn(v); void setTorch(stream.current!, v).catch(() => setTorchOn(null)) }}><Icon name="bolt" size={21} weight={2} /></button>
          : <span />}
      </div>
      <div className="camera-mid">
        <div className="camera-stage" ref={stage} style={unit ? { aspectRatio: `${size!.w} / ${size!.h}`, ['--ar' as string]: size!.w / size!.h } : { opacity: 0 }}>
          <video ref={video} playsInline muted autoPlay onLoadedMetadata={(e) => setSize({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })}
            onResize={(e) => e.currentTarget.videoWidth && setSize({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })} />
          {unit && (
            <svg viewBox={`0 0 ${unit.w * 1000} ${unit.h * 1000}`} aria-hidden>
              <path ref={outline} className="outline" />
              <path ref={trace} className="trace" pathLength={1} />
            </svg>
          )}
          {flash > 0 && <motion.div key={flash} className="flash" initial={{ opacity: 0.85 }} animate={{ opacity: 0 }} transition={{ duration: 0.45 }} />}
        </div>
        {!size && !problem && <div className="camera-wait"><Spinner size={30} /></div>}
        {problem && (
          <div className="camera-problem">
            <div className="title-3">{TROUBLE[problem][0]}</div>
            <p>{TROUBLE[problem][1]}</p>
            <button className="btn main" onClick={() => void open()}>Try again</button>
            <button className="btn dark" onClick={() => file.current?.click()}>Use a photo instead</button>
          </div>
        )}
        {size && !problem && <div className="camera-hint" role="status"><span>{hint}</span></div>}
      </div>
      <div className="camera-foot">
        <button className="dark-round big" aria-label="Pick a photo from this device" onClick={() => file.current?.click()}><Icon name="images" size={25} /></button>
        <button className="shutter" aria-label="Take photo" disabled={!size || paused} onClick={() => void fire()}><i /></button>
        <button className={`auto ${auto ? 'on' : ''}`} aria-pressed={auto} onClick={() => { tick(); onAuto(!auto) }}>Auto<small>{auto ? 'On' : 'Off'}</small></button>
      </div>
      <input ref={file} type="file" accept="image/*" hidden onChange={(e) => void pick(e.target.files?.[0])} />
    </motion.div>
  )
}
