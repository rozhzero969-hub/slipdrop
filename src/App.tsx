import { MotionConfig } from 'motion/react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { restoreLogin, useAuth } from './lib/auth'
import { pruneImages } from './lib/images'
import { startOutbox, stopOutbox } from './lib/outbox'
import { startReceipts, stopReceipts } from './lib/receipts'
import { configured } from './lib/supabase'
import { Login } from './Login'
import { Toasts } from './ui/kit'

const PhoneApp = lazy(() => import('./phone/PhoneApp'))
const DeskApp = lazy(() => import('./desk/DeskApp'))

const wideQuery = window.matchMedia('(min-width: 760px)')
function useWide() {
  const [wide, set] = useState(wideQuery.matches)
  useEffect(() => {
    const f = () => set(wideQuery.matches)
    wideQuery.addEventListener('change', f)
    return () => wideQuery.removeEventListener('change', f)
  }, [])
  return wide
}

export function App() {
  const { status, profile } = useAuth()
  const wide = useWide()
  useEffect(() => { void restoreLogin(); setTimeout(pruneImages, 8000) }, [])

  const team = profile?.team_id
  const sends = profile?.role === 'sender'
  useEffect(() => {
    if (!team) return
    void startReceipts(team)
    if (sends) void startOutbox(team)
    return () => { stopReceipts(); stopOutbox() }
  }, [team, sends])

  return (
    <MotionConfig reducedMotion="user">
      {!configured ? <p style={{ padding: 32 }}>This copy of SlipDrop isn’t connected to a database yet. Set VITE_SUPABASE_URL and VITE_SUPABASE_KEY, then build again.</p>
        : status === 'loading' ? null
        : !profile ? <Login />
        : <Suspense fallback={null}>{sends || !wide ? <PhoneApp profile={profile} /> : <DeskApp profile={profile} />}</Suspense>}
      <Toasts />
    </MotionConfig>
  )
}
