import React, { createContext, useContext, useState, useEffect } from 'react';

const NiksContext = createContext();

export const useNiks = () => {
  const context = useContext(NiksContext);
  if (!context) {
    throw new Error('useNiks must be used within a NiksProvider');
  }
  return context;
};

export const NiksProvider = ({ children }) => {
  // Initialize with a safe default position, will be corrected in useEffect
  const [state, setState] = useState({
    isActivated: false, // becomes true after the user clicks "Launch NIKS"
    isOpen: false,
    position: { x: 0, y: 0 }, // Will be corrected by useEffect
    size: 'mini', // mini or expanded
    lastInteraction: Date.now(),
    isDragging: false
  });

  const updateNiksState = (updates) => {
    setState(prev => {
      const nextState = { ...prev, ...updates };
      console.log('[NIKS] state updated', nextState);
      return nextState;
    });
  };

  // Save position to localStorage when it changes
  useEffect(() => {
    if (!state.isDragging) {
      localStorage.setItem('niks-position', JSON.stringify(state.position));
    }
  }, [state.position, state.isDragging]);

  // Set position to bottom-right corner on mount and whenever window size changes significantly
  useEffect(() => {
    const setPositionToBottomRight = () => {
      // Only update if not currently dragging to avoid interfering with user interaction
      if (!state.isDragging) {
        const x = Math.max(0, window.innerWidth - 80);
        const y = Math.max(0, window.innerHeight - 80);
        setState(prev => ({ ...prev, position: { x, y } }));
      }
    };

    // Set initial position
    setPositionToBottomRight();

    // Listen for resize events to adjust position
    const handleResize = () => {
      setPositionToBottomRight();
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [state.isDragging]);

  // Load position from localStorage on init
  useEffect(() => {
    const savedPosition = localStorage.getItem('niks-position');
    if (savedPosition) {
      try {
        const parsed = JSON.parse(savedPosition);
        // Only use saved position if it's valid and not currently dragging
        if (!state.isDragging && parsed.x >= 0 && parsed.y >= 0) {
          setState(prev => ({ ...prev, position: parsed }));
        }
      } catch (e) {
        console.warn('Failed to parse NIKS position from localStorage', e);
      }
    }
  }, [state.isDragging]);

  return (
    <NiksContext.Provider value={{
      ...state,
      updateNiksState
    }}>
      {children}
    </NiksContext.Provider>
  );
};

export { NiksContext };