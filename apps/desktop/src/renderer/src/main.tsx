// First stylesheet: declares the cascade layers before any component brings its own styles.
import './styles/layers.css';
import './styles/tokens.css';
import './link/ui/ui.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { LinkApp } from './link/LinkApp';
import { LicenseGate } from './link/components/LicenseGate';
import { useShortcutStore } from './link/stores/shortcut-store';
import { installRendererErrorLog } from './link/runtime/renderer-error-log';
import './link/link.css';
import './link/project-workspace.css';
import './link/appearance.css';
import './link/home-layout.css';
import './link/settings-content.css';
import './link/lighting.css';
import './link/properties.css';
import './link/timeline-editing.css';
import './link/interface.css';


const root = document.getElementById('root');
if (!root) throw new Error('Renderer root element is missing');

if (location.hash === '#desk-monitor') {
  void import('./link/components/DeskStage').then(({ DeskMonitor }) => ReactDOM.createRoot(root).render(<DeskMonitor />));
} else {
  installRendererErrorLog();
  useShortcutStore.getState().load();
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <LicenseGate><LinkApp /></LicenseGate>
    </React.StrictMode>
  );
}
