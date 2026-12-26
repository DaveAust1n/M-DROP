# M-DROP

**Move it with a flick.** M-DROP is a browser-based image transfer experiment. Pair a laptop and phone with a QR code, then send an image directly between browsers using WebRTC.

## Live URL
https://m-drop-eight.vercel.app/

## MVP features
- Laptop creates a random pairing room and QR code.
- Phone opens the sender page by scanning the QR code.
- WebRTC Data Channel transfers image bytes directly between devices.
- Supabase Realtime carries WebRTC signalling (offer, answer and ICE candidates) only.
- Device Motion API detects a quick flick and triggers a send.
- Manual send button remains available if motion is unsupported or permission is denied.
- No accounts, database tables, image bucket or image storage.

## Stack
React, TypeScript, Vite, Supabase Realtime, WebRTC Data Channels, Device Motion API, Vercel.

## 1. Supabase
Create a Supabase project and copy its Project URL and publishable key (or legacy anon key). Make sure Realtime is enabled.

M-DROP uses public Realtime channels with a cryptographically random room identifier. The room identifier acts as a bearer pairing link: only share it with the device you intend to pair. No database tables, Storage buckets, or service-role key are required for this MVP.

## 2. Environment variables
Copy .env.example to .env.local and fill in:

~~~env
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY
~~~

Never put a Supabase service_role key or secret key in a Vite environment variable.

## 3. Run locally
~~~bash
npm install
npm run dev
~~~

For phone testing, expose the Vite dev server to your LAN. Device motion and camera/QR workflows should be tested on HTTPS in a deployed environment.

## 4. Deploy to Vercel
Import DaveAust1n/M-DROP into Vercel and add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY as environment variables. Deploy the main branch.

## Browser and network notes
- Device Motion requires a secure context (HTTPS, except localhost) and may require a permission gesture, especially on iOS.
- Direct WebRTC connectivity depends on both networks. This MVP includes a public STUN server. Some restrictive networks may require a TURN relay.
- Flick sensitivity varies by device. Use the Send button if motion events are unsupported or inconsistent.
- Keep both devices online and the browser tabs open during transfer.
- First version supports one image at a time.

## Privacy and limitations
Image bytes are sent over an encrypted WebRTC data channel and are not uploaded to M-DROP or Supabase. Supabase Realtime carries connection metadata only. Pairing rooms use random identifiers; do not publish pairing QR codes or links. Public Realtime topics are not an authentication system. Before a public production launch, add stronger room authorization, expiry enforcement, rate limits, a TURN service, and wider browser/device testing.

## License
MIT