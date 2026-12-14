import React from 'react';
import ReactDOM from 'react-dom/client';
import { initSentry } from './sentry';
import App from './App.jsx';
import './index.css';
import './lib/modalKeys';
import './lib/scrollReveal';
import './lib/rowPill';
import { initApp } from './native/app';
import { initLiquidGlass } from './lib/liquidGlass';

initSentry();
initApp();
initLiquidGlass();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
