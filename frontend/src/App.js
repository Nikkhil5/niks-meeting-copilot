import React, { useState, useEffect } from 'react';
import './App.css';
import NiksCompanion from './components/NiksCompanion';
import LaunchScreen from './components/LaunchScreen';
import HomeUpload from './components/HomeUpload';
import MeetingWorkspace from './components/workspace/MeetingWorkspace';
import BotBridge from './pet/BotBridge';
import { useNiks } from './context/NiksContext';

function App() {
  const [isInitialized, setIsInitialized] = useState(false);
  const [isElectronPet] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('electron_pet') === '1';
    } catch {
      return false;
    }
  });
  const [view, setView] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).has('session_id') ? 'workspace' : 'launch';
    } catch {
      return 'launch';
    }
  });
  const [workspaceNav, setWorkspaceNav] = useState('live');
  const { updateNiksState } = useNiks();

  useEffect(() => {
    setIsInitialized(true);
  }, []);

  // Step 1 -> Step 2: Landing page "Launch NIKS" activates floating bot and opens Dashboard
  const handleLaunch = () => {
    setView('home');
    updateNiksState({
      isActivated: true,
      isOpen: false,
      position: {
        x: Math.max(0, window.innerWidth - 80),
        y: Math.max(0, window.innerHeight - 80),
      },
      lastInteraction: Date.now(),
    });
  };

  // Step 2 -> Step 3: Dashboard "Start live session" opens 3-column MeetingWorkspace.
  // Sidebar entries open the workspace on their own section.
  const handleStartWorkspace = (nav = 'live') => {
    setWorkspaceNav(nav);
    setView('workspace');
    updateNiksState({
      isActivated: true,
      lastInteraction: Date.now(),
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

  if (isElectronPet) {
    return (
      <div className="App niks-electron-pet-app">
        <NiksCompanion isElectronPet />
      </div>
    );
  }

  return (
    <div className="App">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      {view === 'launch' && (
        <div className="main-content" id="main-content">
          <LaunchScreen onLaunch={handleLaunch} />
        </div>
      )}

      {view === 'home' && (
        <div className="main-content" id="main-content">
          <HomeUpload onLaunch={handleStartWorkspace} />
        </div>
      )}

      {view === 'workspace' && (
        <main id="main-content">
          <MeetingWorkspace
            initialNav={workspaceNav}
            autoStart={workspaceNav === 'live'}
            onBackToUpload={() => setView('home')}
          />
        </main>
      )}

      {/* In the browser the floating companion is the bot. In Electron the
          desktop pet window is the bot, so do not draw a second one. */}
      {!(typeof window !== 'undefined' && window.niksDesktop?.isElectron) && <NiksCompanion />}
      <BotBridge />
    </div>
  );
}

export default App;
