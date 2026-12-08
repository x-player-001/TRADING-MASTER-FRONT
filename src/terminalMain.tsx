import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ConfigProvider, theme } from 'antd';
import LiveTerminal from './pages/LiveTerminal';
import './index.scss';

// Register minimal SW so browsers offer one-click desktop icon installation (PWA)
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/terminal-sw.js').catch(() => {
      // ignore registration errors on unsupported origins
    });
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConfigProvider
      theme={{
        algorithm: theme.darkAlgorithm,
        token: {
          colorBgBase: '#0b0e14',
          colorBgContainer: '#111621',
          colorBorder: '#1e2636',
          colorPrimary: '#38bdf8',
        },
      }}
    >
      <LiveTerminal />
    </ConfigProvider>
  </StrictMode>,
);
