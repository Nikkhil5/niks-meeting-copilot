/**
 * LiveKit room & WebRTC track publisher wrapper for NIKS Offscreen Document.
 * Uses global `LivekitClient` SDK when loaded, or reports fallback-to-REST cleanly.
 */
class NiksLiveKitClient {
  constructor() {
    this.room = null;
    this.publishedTracks = new Map(); // sourceType -> LocalAudioTrack
    this.isConnected = false;
  }

  async connect(url, token, callbacks = {}) {
    const sdk = globalThis.LivekitClient;
    if (!sdk || !sdk.Room) {
      throw new Error("LiveKit JS SDK not bundled; falling back to REST chunk transport");
    }

    this.room = new sdk.Room({
      adaptiveStream: false,
      dynacast: false,
    });

    this.room.on(sdk.RoomEvent.Disconnected, () => {
      this.isConnected = false;
      if (callbacks.onDisconnected) callbacks.onDisconnected();
    });

    this.room.on(sdk.RoomEvent.Reconnecting, () => {
      if (callbacks.onReconnecting) callbacks.onReconnecting();
    });

    this.room.on(sdk.RoomEvent.Reconnected, () => {
      this.isConnected = true;
      if (callbacks.onReconnected) callbacks.onReconnected();
    });

    await this.room.connect(url, token);
    this.isConnected = true;
  }

  async publishMediaStreamTrack(mediaStreamTrack, sourceType) {
    if (!this.room || !this.isConnected) {
      throw new Error("LiveKit room is not connected");
    }
    const sdk = globalThis.LivekitClient;
    const localTrack = new sdk.LocalAudioTrack(mediaStreamTrack, undefined, false);
    const pub = await this.room.localParticipant.publishTrack(localTrack, {
      name: sourceType,
      source: sourceType === "microphone_audio" ? sdk.Track.Source.Microphone : sdk.Track.Source.ScreenShareAudio,
    });
    this.publishedTracks.set(sourceType, localTrack);
    return pub;
  }

  async disconnect() {
    for (const track of this.publishedTracks.values()) {
      try {
        track.stop();
      } catch {}
    }
    this.publishedTracks.clear();
    if (this.room) {
      try {
        await this.room.disconnect();
      } catch {}
      this.room = null;
    }
    this.isConnected = false;
  }
}

globalThis.NiksLiveKitClient = NiksLiveKitClient;
