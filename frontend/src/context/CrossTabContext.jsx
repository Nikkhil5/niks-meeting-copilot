import React, { createContext, useContext, useRef, useEffect, useCallback } from 'react';

const CrossTabContext = createContext();

/**
 * Stable identifier for THIS browsing context (tab), used to ignore our own
 * broadcasts. A plain string is structured-cloneable; `window` is NOT — posting
 * it throws DataCloneError, which is why the previous implementation silently
 * failed to deliver any cross-tab message.
 */
const TAB_SOURCE_ID =
  typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);

export const useCrossTab = () => {
  const context = useContext(CrossTabContext);
  if (!context) {
    throw new Error('useCrossTab must be used within a CrossTabProvider');
  }
  return context;
};

export const CrossTabProvider = ({ children }) => {
  const channelRef = useRef(null);
  const listenersRef = useRef(new Map());

  // Create the BroadcastChannel exactly once for the lifetime of the provider.
  // (The previous version re-created it on every subscribe/unsubscribe, which
  // dropped in-flight messages.)
  useEffect(() => {
    let channel = null;
    try {
      channel = new BroadcastChannel('niks-companion');
    } catch (err) {
      // Older browsers / unsupported environments: degrade to no-op so the app
      // still renders. Companion state simply won't sync across tabs.
      console.warn('BroadcastChannel unavailable; cross-tab sync disabled.', err);
      return undefined;
    }

    channelRef.current = channel;

    channel.onmessage = (event) => {
      const { type, payload, source } = event.data || {};
      // Ignore messages this tab sent itself.
      if (source === TAB_SOURCE_ID) return;

      listenersRef.current.forEach((listener) => {
        try {
          listener({ type, payload, source });
        } catch (err) {
          console.error('Error in cross-tab listener:', err);
        }
      });
    };

    return () => {
      channel.onmessage = null;
      channel.close();
      channelRef.current = null;
    };
  }, []);

  // Stable subscribe: registers a listener and returns an unsubscribe fn.
  const subscribe = useCallback((callback) => {
    const id =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : Math.random().toString(36).slice(2);
    listenersRef.current.set(id, callback);
    return () => {
      listenersRef.current.delete(id);
    };
  }, []);

  // Stable publish: posts a structured-cloneable message to other tabs.
  const publish = useCallback((type, payload) => {
    const channel = channelRef.current;
    if (!channel) return;
    try {
      channel.postMessage({ type, payload, source: TAB_SOURCE_ID });
    } catch (err) {
      console.error('Failed to publish cross-tab message:', err);
    }
  }, []);

  return (
    <CrossTabContext.Provider value={{ subscribe, publish }}>
      {children}
    </CrossTabContext.Provider>
  );
};

export { CrossTabContext };
