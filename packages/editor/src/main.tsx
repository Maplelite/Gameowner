import { revealApp } from './pwa/index.js';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import './styles.css';

// The loading screen of index.html goes when the first view is ready and the start check
// behind it (the server's build, the service worker) is done.
let firstView!: () => void;
revealApp(new Promise<void>((resolve) => (firstView = resolve)));
createRoot(document.getElementById('root')!).render(<App onFirstView={firstView} />);
