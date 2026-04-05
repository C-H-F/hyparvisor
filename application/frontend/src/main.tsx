import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { TooltipProvider } from './components/shadcn/ui/tooltip.tsx';

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <div id="appwrap">
      <TooltipProvider>
        <App />
      </TooltipProvider>
    </div>
  </React.StrictMode>
);
