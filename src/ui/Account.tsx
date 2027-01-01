import { useEffect, useState } from 'react'
import { changePassword, signOut, type Profile } from '../lib/auth'
import { forgetImages } from '../lib/images'
import { useOutbox } from '../lib/outbox'
import { forgetReceipts, storageUsed } from '../lib/receipts'
import { Icon, Spinner } from './icons'
import { Dialog, toast } from './kit'

const ROOM = 1024 ** 3   // the free plan's photo storage

export function StorageRow() {
  const [used, setUsed] = useState<number | null>(null)
  useEffect(() => { void storageUsed().then(setUsed) }, [])
  const mb = used === null ? null : used / 1024 ** 2
  return (
    <div className="row" style={{ display: 'block', padding: '14px 18px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Photo storage</span><span className="value num">{mb === null ? '–' : `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB of 1 GB`}</span></div>
      <div className="meter" role="img" aria-label={`${Math.round(((used ?? 0) / ROOM) * 100)}% used`}><i style={{ width: `${Math.max(1, Math.min(100, ((used ?? 0) / ROOM) * 100))}%` }} /></div>
    </div>
  )
}

export function AccountRows({ profile }: { profile: Profile }) {
  const [editing, setEditing] = useState(false)
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const unsent = useOutbox().length

  async function save() {
    if (pass.length < 8 || busy) return
    setBusy(true)
    const p = await changePassword(pass)
    setBusy(false)
    if (p) return toast(p, true)
    setPass('')
    setEditing(false)
    toast('Password changed')
  }
  return (
    <>
      <div className="group">
        {editing ? (
          <form className="row" onSubmit={(e) => { e.preventDefault(); void save() }}>
            <input type="text" hidden readOnly autoComplete="username" value={profile.username} />
            <input className="field" type="password" autoFocus autoComplete="new-password" placeholder="New password, 8 characters or more" aria-label="New password" value={pass} onChange={(e) => setPass(e.target.value)} />
            <button className="link" disabled={pass.length < 8 || busy}>{busy ? <Spinner /> : 'Save'}</button>
          </form>
        ) : <button className="row" onClick={() => setEditing(true)}><Icon name="key" size={21} /><span className="grow">Change password</span></button>}
        <button className="row" style={{ color: 'var(--red)' }} onClick={() => setLeaving(true)}><Icon name="out" size={21} /><span className="grow">Sign out</span></button>
      </div>
      <Dialog open={leaving} title="Sign out?" onClose={() => setLeaving(false)}
        choices={[{ label: 'Sign out', kind: 'danger', run: () => void (async () => { await signOut(); await forgetReceipts(profile.team_id); await forgetImages() })() }, { label: 'Stay signed in' }]}>
        {unsent ? `${unsent} ${unsent === 1 ? 'photo hasn’t' : 'photos haven’t'} been sent yet. ${unsent === 1 ? 'It goes' : 'They go'} out the next time you sign in here.` : 'You’ll need your username and password to get back in.'}
      </Dialog>
    </>
  )
}
