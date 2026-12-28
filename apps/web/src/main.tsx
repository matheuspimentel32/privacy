import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { router } from './app.js';
import { I18nProvider } from './lib/i18n.js';
import './styles.css';

createRoot(document.getElementById('root')!).render(<StrictMode><I18nProvider><RouterProvider router={router} /></I18nProvider></StrictMode>);
