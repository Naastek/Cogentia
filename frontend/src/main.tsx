import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { NotificationProvider, ScrollbarsProvider } from '@ds';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ScrollbarsProvider>
    <NotificationProvider>
      <App />
    </NotificationProvider>
    </ScrollbarsProvider>
  </StrictMode>
);
