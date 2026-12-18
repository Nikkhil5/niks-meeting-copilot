import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';

const root = ReactDOM.createRoot(document.getElementById('root'));

if (typeof window !== 'undefined' && window.location.hash === '#/pet') {
  import('./pet/PetApp').then(({ default: PetApp }) => {
    root.render(
      <React.StrictMode>
        <PetApp />
      </React.StrictMode>
    );
  });
} else {
  Promise.all([
    import('./App'),
    import('./context/MeetingSessionContext'),
    import('./context/NiksContext'),
    import('./context/CrossTabContext'),
  ]).then(
    ([
      { default: App },
      { MeetingSessionProvider },
      { NiksProvider },
      { CrossTabProvider },
    ]) => {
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
    }
  );
}
