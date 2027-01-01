/** Opens the back camera at the highest resolution it offers. */

const PICK = 'slipdrop-lens'

export type CameraProblem = 'denied' | 'missing' | 'busy'

const wanted = (v: MediaTrackConstraints): MediaStreamConstraints => ({
  audio: false,
  video: { ...v, width: { ideal: 4032 }, height: { ideal: 3024 }, frameRate: { ideal: 30 } },
})

export async function openCamera(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(), { problem: 'missing' as CameraProblem })
  const lens = localStorage.getItem(PICK)
  try {
    if (lens) {
      try { return await navigator.mediaDevices.getUserMedia(wanted({ deviceId: { exact: lens } })) }
      catch (e) { if ((e as Error).name === 'NotAllowedError') throw e; localStorage.removeItem(PICK) }
    }
    const first = await navigator.mediaDevices.getUserMedia(wanted({ facingMode: { ideal: 'environment' } }))
    // Pro iPhones can't focus up close with the plain wide lens. Their combined "triple" and "dual wide"
    // cameras switch to the close-up lens by themselves, which is what small print needs.
    const all = await navigator.mediaDevices.enumerateDevices()
    const back = all.filter((d) => d.kind === 'videoinput' && /back|rear/i.test(d.label))
    const better = back.find((d) => /triple/i.test(d.label)) ?? back.find((d) => /dual wide/i.test(d.label))
    const current = first.getVideoTracks()[0]
    if (better?.deviceId && better.deviceId !== current.getSettings().deviceId) {
      try {
        current.stop()
        const s = await navigator.mediaDevices.getUserMedia(wanted({ deviceId: { exact: better.deviceId } }))
        localStorage.setItem(PICK, better.deviceId)
        return s
      } catch { return await navigator.mediaDevices.getUserMedia(wanted({ facingMode: { ideal: 'environment' } })) }
    }
    return first
  } catch (e) {
    const name = (e as Error).name
    throw Object.assign(new Error(name), {
      problem: (name === 'NotAllowedError' ? 'denied' : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'missing' : 'busy') as CameraProblem,
    })
  }
}

export const hasTorch = (s: MediaStream) => Boolean((s.getVideoTracks()[0].getCapabilities?.() as { torch?: boolean } | undefined)?.torch)
export const setTorch = (s: MediaStream, on: boolean) =>
  s.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] })

const nextFrame = (v: HTMLVideoElement) => new Promise<void>((ok) => {
  const t = setTimeout(ok, 120)
  if ('requestVideoFrameCallback' in v) v.requestVideoFrameCallback(() => { clearTimeout(t); ok() })
})

/** Takes three frames in quick succession and keeps the sharpest one. */
export async function shoot(video: HTMLVideoElement, measure: (c: HTMLCanvasElement) => number): Promise<HTMLCanvasElement> {
  let best: HTMLCanvasElement | null = null
  let bestScore = -1
  for (let i = 0; i < 3; i++) {
    if (i) await nextFrame(video)
    const c = document.createElement('canvas')
    c.width = video.videoWidth
    c.height = video.videoHeight
    c.getContext('2d')!.drawImage(video, 0, 0)
    const s = measure(c)
    if (s > bestScore) {
      if (best) best.width = best.height = 0   // hand the memory back at once; iOS is strict about it
      best = c
      bestScore = s
    } else c.width = c.height = 0
  }
  return best!
}
