import '@fontsource-variable/geist'
import '@fontsource-variable/roboto-flex'
import '@fontsource-variable/geist-mono'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import { UIProvider } from './ui.jsx'
import './tokens.css'
import './styles.css'
import './m3.css'

createRoot(document.getElementById('root')).render(<UIProvider><App /></UIProvider>)
