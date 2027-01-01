import { motion, useAnimationControls } from 'motion/react'
import { useState, type FormEvent } from 'react'
import { signIn } from './lib/auth'
import { Spinner } from './ui/icons'
import { Mark } from './ui/Mark'

export function Login() {
  const [name, setName] = useState('')
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const shake = useAnimationControls()

  async function go(e: FormEvent) {
    e.preventDefault()
    if (busy || !name.trim() || !pass) return
    setBusy(true)
    setProblem('')
    const p = await signIn(name, pass)
    setBusy(false)
    if (p) { setProblem(p); void shake.start({ x: [0, -9, 8, -6, 4, 0], transition: { duration: 0.42 } }) }
  }

  return (
    <main className="login">
      <form onSubmit={go}>
        <Mark />
        <h1 className="title-1">SlipDrop</h1>
        <p>Snap a receipt on your phone.<br />Find it on your PC, cropped and named.</p>
        <motion.div className="group" animate={shake}>
          <label className="row"><span className="login-label">Username</span>
            <input className="field" value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="next" required />
          </label>
          <label className="row"><span className="login-label">Password</span>
            <input className="field" type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="current-password" enterKeyHint="go" required />
          </label>
        </motion.div>
        <div className="login-problem" role="alert">{problem}</div>
        <button className="btn main wide" disabled={busy || !name.trim() || !pass}>{busy ? <Spinner /> : 'Sign in'}</button>
      </form>
    </main>
  )
}
