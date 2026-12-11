import React, { useState, useEffect } from 'react';
import './App.css';
import NiksCompanion from './components/NiksCompanion';
import HomeUpload from './components/HomeUpload';
import MeetingWorkspace from './components/workspace/MeetingWorkspace';
import { useNiks } from './context/NiksContext';

function App() {
  const [isInitialized, setIsInitialized] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).has('session_id');
    } catch {
      return false;
    }
  });
  const { updateNiksState } = useNiks();

  // Initialize app
  useEffect(() => {
    setIsInitialized(true);
  }, []);

  const handleLaunch = () => {
    // Open the 3-column Meeting Workspace immediately AND activate the NIKS avatar
    setWorkspaceOpen(true);

    updateNiksState({
      isActivated: true, // <-- makes the NIKS avatar render/visible
      isOpen: false,     // HUD starts closed (user clicks avatar to open)
      position: {
        x: Math.max(0, window.innerWidth - 80), // bottom-right corner with margin
        y: Math.max(0, window.innerHeight - 80)
      },
      lastInteraction: Date.now()
    });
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

      {/* Main application content - Home Screen or 3-column Meeting Workspace */}
      {workspaceOpen ? (
        <main id="main-content">
          <MeetingWorkspace onBackToUpload={() => setWorkspaceOpen(false)} />
        </main>
      ) : (
        <div className="main-content" id="main-content">
          <HomeUpload onLaunch={handleLaunch} />
        </div>
      )}

      {/* NIKS AI Companion - Floats above all content */}
      <NiksCompanion />
    </div>
  );
}

export default App;