import React, { useState, useEffect } from 'react';
import './App.css';
import NiksCompanion from './components/NiksCompanion';
import HomeUpload from './components/HomeUpload';
import { useNiks } from './context/NiksContext';

function App() {
  const [isInitialized, setIsInitialized] = useState(false);
  const { updateNiksState } = useNiks();

  // Initialize app
  useEffect(() => {
    // Initialize cross-tab communication
    // This would typically be done in a root layout or index.js
    setIsInitialized(true);
  }, []);

  const handleLaunch = () => {
    // Called when the user clicks "Launch NIKS" in HomeUpload.
    // Activate the companion so the avatar becomes visible, position it in the
    // bottom-right corner, and keep the HUD closed (user clicks avatar to open).
    console.log('[LAUNCH] App.handleLaunch fired');

    updateNiksState({
      isActivated: true, // <-- makes the NIKS avatar render/visible
      isOpen: false,     // HUD starts closed
      position: {
        x: Math.max(0, window.innerWidth - 80), // bottom-right corner with margin
        y: Math.max(0, window.innerHeight - 80)
      },
      lastInteraction: Date.now()
    });

    console.log('[LAUNCH] NIKS activated');
  };

  if (!isInitialized) {
    return (
      <div className="App">
        <div className="flex items-center justify-center h-screen">
          <div className="text-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-amber-500"></div>
            <p className="mt-4">Initializing NIKS AI Companion...</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="App">
      {/* Skip to main content link for accessibility */}
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      {/* Main application content - Home Screen */}
      <div className="main-content" id="main-content">
        <HomeUpload onLaunch={handleLaunch} />
      </div>

      {/* NIKS AI Companion - Floats above all content */}
      <NiksCompanion />
    </div>
  );
}

export default App;