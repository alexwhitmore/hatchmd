/** The entry for published sites' video.js (see scripts/build-video-js.mjs) */
import { wireVideos } from './video.ts'

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => wireVideos())
else wireVideos()
