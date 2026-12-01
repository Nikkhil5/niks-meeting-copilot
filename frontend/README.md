# Meeting Copilot Frontend - NIKS AI Companion

This frontend provides an Iron Man-inspired AI companion interface for the Meeting Copilot application.

## Components

### NiksCompanion.jsx
A floating HUD widget styled with Iron Man aesthetics that provides:
- Persistent floating button with Arc Reactor core animation
- Glassmorphism popup dashboard on click
- Live audio/mic integration simulation with visual feedback
- Dynamic display of executive summary, discussion points, and action items
- Futuristic dark theme with amber/cyan accents

## Features Implemented

1. **Floating HUD Widget**:
   - Iron Man Red & Gold gradient background
   - Glowing cyan Arc Reactor core with pulsating animation
   - Rotating outer ring effect
   - Hover effects and smooth transitions

2. **Interactive Popup Window**:
   - Semi-transparent dark glassmorphism design
   - Backdrop blur effect
   - Smooth slide-in animation
   - Close button with hover effects

3. **Live Audio/Mic Integration State**:
   - "Listen Live" toggle button
   - Animated pulsing indicator (Listening/Standby states)
   - Visual feedback with cyan pulse when active
   - Ready for real Web Audio API integration

4. **Dynamic Summary & Action Items View**:
   - Executive summary display area
   - Discussion points bullet list
   - Action items checklist with completion tracking
   - Data fetched from backend services (mocked in component)

5. **Clean & Futuristic UI**:
   - Dark theme slate-900 background
   - Amber and cyan accent colors
   - Smooth transitions and animations
   - Glassmorphism effects with backdrop-filter
   - Responsive design for different screen sizes

## Usage

1. Ensure you have Node.js installed (v16+ recommended)
2. Install dependencies: `npm install`
3. Start the development server: `npm start`
4. The NIKS AI Companion will float in the bottom-right corner of the application

## Backend Integration

The component is designed to work with the Meeting Copilot backend services:
- Fetches summary data from meeting summary service
- Can be extended to connect to real audio capture APIs
- Action item updates can be sent back to backend
- All API endpoints follow the existing backend structure

## Customization

- Color scheme can be adjusted in tailwind.config.js
- Animations can be modified in NiksCompanion.css
- Backend API endpoints can be updated in the component's useEffect hooks
- Audio integration can be enhanced with actual Web API implementation

## Notes

- This is a frontend-only implementation that assumes the Meeting Copilot backend is running
- For audio capture implementation, you would need to add:
  - Navigator.mediaDevices.getUserMedia() API
  - AudioContext for visualization
  - WebSocket or API connection to send audio data to backend
- The component uses mock data for demonstration; replace with actual API calls in production