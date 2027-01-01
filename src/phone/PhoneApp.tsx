import { AnimatePresence } from 'motion/react'
import { useCallback, useEffect, useState } from 'react'
import type { Profile } from '../lib/auth'
import { send } from '../lib/outbox'
import type { Receipt } from '../lib/receipts'
import { warmScanner } from '../scan/scanner'
import { toast } from '../ui/kit'
import { Camera } from './Camera'
import { Detail } from './Detail'
import { Home } from './Home'
import { NumberSheet } from './NumberSheet'
import { Review, type Shot } from './Review'
import { Settings } from './Settings'

/** What the next photo is for. */
export interface Job { invoice: string; replaces?: Receipt }

const AUTO = 'slipdrop-auto'

export default function PhoneApp({ profile }: { profile: Profile }) {
  const canSend = profile.role === 'sender'
  const [asking, setAsking] = useState(false)
  const [job, setJob] = useState<Job | null>(null)
  const [shot, setShot] = useState<Shot | null>(null)
  const [again, setAgain] = useState(false)
  const [viewing, setViewing] = useState<string | null>(null)
  const [settings, setSettings] = useState(false)
  const [auto, setAuto] = useState(() => localStorage.getItem(AUTO) !== 'off')

  useEffect(() => { if (canSend) warmScanner().catch(() => {}) }, [canSend])
  const changeAuto = useCallback((v: boolean) => { setAuto(v); localStorage.setItem(AUTO, v ? 'on' : 'off') }, [])

  // the strip behind the iPhone's clock turns black with the camera
  const dark = Boolean(job)
  useEffect(() => {
    if (!dark) return
    const tags = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')]
    const before = tags.map((t) => t.content)
    tags.forEach((t) => { t.content = '#000000' })
    return () => tags.forEach((t, i) => { t.content = before[i] })
  }, [dark])

  const start = (j: Job) => { setAsking(false); setViewing(null); setAgain(false); setShot(null); setJob(j) }
  const close = useCallback(() => { setJob(null); setShot(null) }, [])

  return (
    <>
      <Home canSend={canSend} onNew={() => setAsking(true)} onOpen={setViewing} onSettings={() => setSettings(true)} />
      {canSend && <NumberSheet open={asking} onClose={() => setAsking(false)} onGo={start} />}
      <Detail id={viewing} canSend={canSend} onClose={() => setViewing(null)} onRetake={start} />
      <Settings open={settings} onClose={() => setSettings(false)} profile={profile} auto={canSend ? auto : undefined} onAuto={changeAuto} />
      <AnimatePresence>
        {job && <Camera key="camera" job={job} auto={auto && !again} onAuto={changeAuto} paused={Boolean(shot)} onClose={close} onShot={setShot} />}
      </AnimatePresence>
      {job && shot && (
        <Review
          job={job} shot={shot}
          onRetake={() => { setShot(null); setAgain(true) }}
          onSend={async (r) => {
            try {
              await send({ invoice: job.invoice, takenAt: new Date(), replaces: job.replaces, ...r })
              return true
            } catch { toast('There’s no room left on this phone to keep the photo. Free some space, then send again.', true); return false }
          }}
          onSent={() => { close(); toast(navigator.onLine ? `${job.invoice} is on its way` : `No signal. ${job.invoice} goes out once you’re back online`) }}
        />
      )}
    </>
  )
}
