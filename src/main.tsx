import '@fontsource-variable/inter'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles/base.css'
import './styles/phone.css'
import './styles/desk.css'

createRoot(document.getElementById('root')!).render(<App />)
