import { animate } from 'motion/react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { squareToQuad } from '../scan/geometry'
import { openPicture, render, wholePicture, type Rendered } from '../scan/scanner'
import type { Bends, Look, Pt, Quad } from '../scan/types'
import { Icon, Spinner } from '../ui/icons'
import { Segments, soft, tick, toast } from '../ui/kit'
import { CropFrame } from './CropFrame'
import type { Job } from './PhoneApp'

export interface Shot { canvas: HTMLCanvasElement; box: DOMRect | null }
interface Box { x: number; y: number; w: number; h: number }
interface Cut { quad: Quad; bends: Bends | null }

const LOOK = 'slipdrop-look'

/** CSS transform that lays a w x h element exactly over four points. */
function lay(q: Quad, w: number, h: number) {
  const m = squareToQuad(q)
  const a = [m[0] / w, m[3] / w, 0, m[6] / w, m[1] / h, m[4] / h, 0, m[7] / h, 0, 0, 1, 0, m[2], m[5], 0, 1]
  return `matrix3d(${a.map((v) => v.toFixed(9)).join(',')})`
}
const corners = (b: Box): Quad => [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]]
const fit = (w: number, h: number, into: Box): Box => {
  const s = Math.min(into.w / w, into.h / h)
  return { x: into.x + (into.w - w * s) / 2, y: into.y + (into.h - h * s) / 2, w: w * s, h: h * s }
}
/** the same corners, named for a picture turned clockwise */
const turned = (q: Quad, turns: number) => [0, 1, 2, 3].map((i) => q[(i + 4 - (turns % 4)) % 4]) as Quad

export function Review({ job, shot, onRetake, onSend, onSent }: {
  job: Job; shot: Shot; onRetake: () => void; onSend: (r: Rendered) => Promise<boolean>; onSent: () => void
}) {
  const { canvas } = shot
  const host = useRef<HTMLDivElement>(null)
  const paper = useRef<HTMLImageElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const [photoBox, setPhotoBox] = useState<Box | null>(null)
  const [cut, setCut] = useState<Cut | null>(null)
  const [draft, setDraft] = useState<Cut | null>(null)       // while cropping by hand
  const [look, setLook] = useState<Look>(() => (localStorage.getItem(LOOK) as Look | null) ?? 'clean')
  const [turns, setTurns] = useState(0)
  const [out, setOut] = useState<(Rendered & { url: string }) | null>(null)
  const [busy, setBusy] = useState(true)
  const [leaving, setLeaving] = useState(false)
  const job_ = useRef(0)
  const lifted = useRef(false)
  const long = Math.max(canvas.width, canvas.height)

  // the frozen photo sits exactly where the live picture was
  useLayoutEffect(() => {
    const a = area.current!.getBoundingClientRect()
    const b = shot.box ? { x: shot.box.x, y: shot.box.y, w: shot.box.width, h: shot.box.height } : fit(canvas.width, canvas.height, { x: a.x, y: a.y, w: a.width, h: a.height })
    setPhotoBox(b)
    canvas.style.cssText = 'width:100%;height:100%;display:block'
    host.current!.replaceChildren(canvas)
  }, [canvas, shot.box])

  useEffect(() => {
    let on = true
    openPicture(canvas).catch(() => null).then((f) => {
      if (!on) return
      if (f) setCut({ quad: f.quad, bends: f.bends })
      else { setBusy(false); setDraft({ quad: wholePicture(canvas.width, canvas.height), bends: null }) }
    })
    return () => { on = false }
  }, [canvas])

  // flatten whenever the crop, look or direction changes
  useEffect(() => {
    if (!cut) return
    const me = ++job_.current
    setBusy(true)
    render({ ...cut, look, turns }).then((r) => {
      if (me !== job_.current) return
      setOut((o) => { if (o) setTimeout(() => URL.revokeObjectURL(o.url), 400); return { ...r, url: URL.createObjectURL(r.photo) } })
      setBusy(false)
    }, () => { if (me === job_.current) { setBusy(false); toast('That didn’t work. Take the photo again.', true) } })
  }, [cut, look, turns])
  useEffect(() => () => { job_.current = -1 }, [])

  // the receipt lifts off the table: from its place in the photo to flat and upright
  const place = useCallback((from: Quad | null) => {
    const el = paper.current, a = area.current?.getBoundingClientRect()
    if (!el || !a || !out) return
    const to = fit(out.width, out.height, { x: a.x + 20, y: a.y + 8, w: a.width - 40, h: a.height - 16 })
    el.style.width = `${to.w}px`
    el.style.height = `${to.h}px`
    const end = corners(to)
    const photo = host.current!
    if (!from) { el.style.transform = lay(end, to.w, to.h); el.style.opacity = '1'; photo.style.opacity = '0'; return }
    animate(0, 1, {
      ...soft,
      onUpdate: (p) => {
        el.style.transform = lay(from.map((c, i) => [c[0] + (end[i][0] - c[0]) * p, c[1] + (end[i][1] - c[1]) * p] as Pt) as Quad, to.w, to.h)
        el.style.opacity = '1'
        photo.style.opacity = String(Math.max(0, 1 - p * 1.25))
      },
    })
  }, [out])

  useLayoutEffect(() => {
    if (!out || !cut || !photoBox || draft) return
    const el = paper.current!
    let on = true
    void el.decode().catch(() => {}).then(() => {
      if (!on) return
      const s = Math.max(photoBox.w, photoBox.h)
      const from = turned(cut.quad.map((p) => [photoBox.x + p[0] * s, photoBox.y + p[1] * s] as Pt) as Quad, turns)
      place(lifted.current ? null : from)
      lifted.current = true
    })
    return () => { on = false }
  }, [out, draft, photoBox]) // eslint-disable-line react-hooks/exhaustive-deps

  function editCrop() {
    if (!cut) return
    tick()
    setDraft(cut)
    lifted.current = false
    host.current!.style.opacity = '1'
    paper.current!.style.opacity = '0'
  }
  function doneCrop() { tick(); setTurns(0); setCut(draft); setDraft(null) }

  async function go() {
    if (!out || leaving) return
    tick()
    setLeaving(true)
    if (!(await onSend(out))) { setLeaving(false); return }
    const el = paper.current!
    const start = el.style.transform
    // fed out through the top of the phone, like paper from a printer
    await animate(0, 1, { duration: 0.52, ease: [0.5, 0, 0.75, 0.3], onUpdate: (p) => { el.style.transform = `translateY(${-p * window.innerHeight}px) ${start}` } })
    onSent()
  }

  return (
    <div className="review" role="dialog" aria-label={`Check the photo for invoice ${job.invoice}`}>
      <div className="camera-top">
        {draft ? <span /> : <button className="dark-round" aria-label="Crop by hand" disabled={!out} onClick={editCrop}><Icon name="crop" size={21} weight={2} /></button>}
        <div className="camera-number num">{job.invoice}</div>
        {draft ? <span /> : <button className="dark-round" aria-label="Turn right" disabled={!out} onClick={() => { tick(); setTurns((t) => (t + 1) % 4) }}><Icon name="rotate" size={21} weight={2} /></button>}
      </div>
      <div className="review-area" ref={area} />
      <div className="review-photo" ref={host} style={photoBox ? { left: photoBox.x, top: photoBox.y, width: photoBox.w, height: photoBox.h } : undefined} />
      <img ref={paper} className="review-paper" src={out?.url} alt={`Cropped receipt ${job.invoice}`} style={{ opacity: 0 }} />
      {draft && photoBox && (
        <CropFrame box={photoBox} source={canvas} long={long} quad={draft.quad} bends={draft.bends} onChange={(quad, bends) => setDraft({ quad, bends })} />
      )}
      {busy && !out && <div className="review-busy"><Spinner size={30} /></div>}
      <div className="review-foot">
        {draft ? (
          <>
            <p className="foot">Drag the corners onto the corners of the receipt.</p>
            <div className="review-actions">
              <button className="btn dark" onClick={() => { if (cut) { setDraft(null) } else onRetake() }}>{cut ? 'Cancel' : 'Retake'}</button>
              <button className="btn main" onClick={doneCrop}>Crop</button>
            </div>
          </>
        ) : (
          <>
            <Segments label="Look" value={look} onChange={(v) => { setLook(v); localStorage.setItem(LOOK, v) }} options={[{ value: 'clean', label: 'Clean' }, { value: 'original', label: 'Original' }, { value: 'mono', label: 'Black & white' }]} />
            <div className="review-actions">
              <button className="btn dark" disabled={leaving} onClick={onRetake}>Retake</button>
              <button className="btn main" disabled={!out || busy || leaving} onClick={() => void go()}>{job.replaces ? 'Replace photo' : 'Send to PC'}</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
