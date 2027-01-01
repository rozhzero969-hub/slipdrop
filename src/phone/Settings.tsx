import type { Profile } from '../lib/auth'
import { AccountRows, StorageRow } from '../ui/Account'
import { Icon } from '../ui/icons'
import { Sheet, Switch } from '../ui/kit'

const ios = /iPhone|iPad/.test(navigator.userAgent)
const installed = window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone

export function Settings({ open, onClose, profile, auto, onAuto }: { open: boolean; onClose: () => void; profile: Profile; auto?: boolean; onAuto: (v: boolean) => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Settings" right={<button className="link" onClick={onClose}>Done</button>}>
      <div className="stack">
        <div className="group"><div className="row" style={{ minHeight: 72 }}>
          <span className="face"><Icon name="person" size={24} /></span>
          <span className="grow"><div className="head">{profile.display_name}</div><div className="foot">{profile.username}, {profile.role === 'sender' ? 'sends receipts' : 'receives receipts'}</div></span>
        </div></div>
        {auto !== undefined && (
          <div>
            <div className="group"><div className="row"><span className="grow">Take photo automatically</span><Switch label="Take photo automatically" on={auto} onChange={onAuto} /></div></div>
            <p className="foot group-note">The camera takes the photo by itself once it sees the whole receipt and you hold still.</p>
          </div>
        )}
        {ios && !installed && (
          <div className="group"><div className="row" style={{ padding: '14px 18px' }}>
            <span className="grow"><div className="head">Put SlipDrop on your Home Screen</div><div className="foot">In Safari, tap Share, then Add to Home Screen. It opens full screen like any other app.</div></span>
          </div></div>
        )}
        <div className="group"><StorageRow /></div>
        <AccountRows profile={profile} />
      </div>
    </Sheet>
  )
}
