# StageForge Desktop Live Capture Physical Smoke Test Checklist (Card A3 / Sprint 82)

**Status:** **NOT RUN** — requires physical hardware and operator verification on Windows and a packaged macOS build. Automated Electron coverage uses mocked streams only and grants zero real OS media access.

## Scope & Residual Risk Note
- Electron camera permission checks/requests (`desktop/capture-permissions.cjs`), macOS camera prompt (`NSCameraUsageDescription` + `com.apple.security.device.camera`), and explicit paginated display-source chooser (`display-capture` → one-shot `setDisplayMediaRequestHandler`) are restricted strictly to the authenticated, focused, non-viewer editor window.
- **Residual risk recorded per security review:** because Chromium routes both `getDisplayMedia` and legacy `getUserMedia({ video: { mandatory: { chromeMediaSource: 'desktop' } } })` through Electron's `display-capture` permission request, silent desktop capture is blocked (the chooser always runs first). After the operator explicitly approves one source, a compromised renderer could theoretically invoke the legacy path within the same grant flow to target a different desktop source; Pitch Viewer, subframes, unfocused windows, and unapproved sessions remain completely blocked.

## 1. Windows Packaged Build (`StageForge-*-win-x64`)

| # | Check | Expected Result | Status |
|---|---|---|---|
| W1 | **Camera allow (multi-surface + pitched A1 wall):** Author a live camera mapping across a secondary/pitched LED wall and click **Live camera** in Studio. | Live camera feed renders across all mapped surfaces; red `LIVE · 1 active` indicator and **Stop live** button stay visible (including when opening Stage Designer). | Not run |
| W2 | **Camera deny:** Disable camera access for desktop apps in Windows Privacy Settings and click **Live camera**. | Denied immediately with clear status message; fallback slate/recorded media stays intact; no crash. | Not run |
| W3 | **Camera unplug (device loss):** With a USB camera live (as the sole or secondary camera), physically unplug the USB cable. | Track transitions to `ended`, live indicator clears, and recorded fallback / unlinked slate restores automatically. | Not run |
| W4 | **Window & screen capture chooser:** Open a second app (e.g. Resolume or media player) and click **Live window**. | Native chooser opens with screens listed first, StageForge's own windows excluded, **Cancel** as default/Esc, and **More…** pagination when > 7 sources exist. Picking a window/screen drives the mapped walls (video only, zero audio). | Not run |
| W5 | **Source window closed mid-capture:** Close the shared external application window while capture is active. | Capture track ends cleanly, live indicator clears, and fallback restores. | Not run |
| W6 | **Privacy & Pitch Viewer check:** Save the Show JSON (v31) while live capture is configured, inspect JSON, and open in **Pitch Viewer**. | Show JSON contains only the authored `livePlaceholder` (zero USB device IDs, OS window handles, window titles, or pixels). Pitch Viewer shows zero live capture controls and requests zero permissions. | Not run |

## 2. macOS Packaged Build (`StageForge-*-mac-arm64.dmg` / `x64`)

| # | Check | Expected Result | Status |
|---|---|---|---|
| M1 | **First-run camera prompt:** Click **Live camera** on a clean macOS profile. | macOS prompts with `NSCameraUsageDescription`; approving connects the live camera even though the system prompt briefly takes window focus; denying restores fallback cleanly. | Not run |
| M2 | **Camera unplug:** Physically unplug an external USB/continuity camera while live. | Track ends cleanly, indicator clears, and fallback surface restores. | Not run |
| M3 | **Screen & window capture:** Grant Screen Recording in System Settings → Privacy & Security, click **Live window**. | Native StageForge chooser opens (screens first, StageForge windows excluded, **Cancel** default, **More…** pagination) and feeds mapped LED walls (video only, no audio). | Not run |
| M4 | **Source window closed:** Close the shared window while live. | Track ends cleanly and fallback restores. | Not run |
| M5 | **macOS revocation + restart:** Revoke **Camera** and **Screen Recording** for StageForge in macOS System Settings, restart StageForge, and click **Live camera** / **Live window**. | Both requests are immediately denied upfront without hanging or re-prompting; fallback surfaces stay intact; zero stray OS capture indicators remain active. | Not run |
