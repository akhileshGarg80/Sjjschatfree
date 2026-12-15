import './initGunEnv';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { applyAppearanceToDocument, loadAppearanceSettings } from './utils/themeSettings';

applyAppearanceToDocument(loadAppearanceSettings());

registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(<App />);
