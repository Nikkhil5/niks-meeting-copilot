import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import { MeetingSessionProvider } from './context/MeetingSessionContext';
import { NiksProvider } from './context/NiksContext';
import { CrossTabProvider } from './context/CrossTabContext';

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <MeetingSessionProvider>
      <NiksProvider>
        <CrossTabProvider>
          <App />
        </CrossTabProvider>
      </NiksProvider>
    </MeetingSessionProvider>
  </React.StrictMode>
);