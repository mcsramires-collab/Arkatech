import { InternalSession } from './components/InternalSession';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { EcosystemRegistryLauncher } from './components/EcosystemRegistryLauncher';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <InternalSession><App /></InternalSession>
    <EcosystemRegistryLauncher />
  </React.StrictMode>
);
