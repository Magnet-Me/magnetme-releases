# Instant Magnet Experience — 40s Reel

Two deliverables for a 40-second, 9:16 vertical reel that walks through the Magnet-Me
event workflow: photographer shoots guests → engages the room → edits on a laptop →
prints magnets → cuts them → boards them → guests collect their keepsake.

## 1. `SHOT-PROMPTS.md` — photorealistic route
A shot-by-shot generation pack (8 clips × ~5s) written for **Veo 3 / Sora / Kling / Runway**.
Paste each prompt into the video-AI tool to generate the *real* photorealistic footage,
then cut the 8 clips together using the edit/caption/music plan at the bottom of the file.
This is the path to the true-to-life reel.

## 2. `hf-reel/` — branded motion-graphics reel (renders here)
A finished, stylised HyperFrames composition telling the same story with animated graphics,
kinetic type and brand styling. Not photorealistic, but a ready-to-post deliverable and a
strong teaser / fallback.

```bash
cd hf-reel
npm run dev      # live preview in the browser
npm run check    # lint + runtime + layout + contrast
npm run render   # render to renders/magnet-me-reel.mp4  (9:16, 1080×1920, 30fps)
```

The rendered file lands at `hf-reel/renders/magnet-me-reel.mp4`.

### Notes
- GSAP is vendored at `hf-reel/vendor/gsap.min.js` so the project renders offline
  (the CDN is blocked in the cloud sandbox).
- Brand palette: ink `#0e0f13`, cream `#f7f2e9`, coral `#ff5a3c`, gold `#ffc24b`.
- No em dashes, Australian English, "live photo magnet experience" positioning.
