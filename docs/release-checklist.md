# Desktop Release Preview Smoke Checklist

Run this checklist before sharing or promoting any StageForge desktop preview build (`v*-preview*` draft pre-release created by `.github/workflows/desktop-release.yml`) or release candidate.

> **Safety prerequisite:** Run every smoke check with physical DMX nodes, stage dimmers, atmospheric machines, and laser projectors **disconnected**. StageForge's desktop builds must launch and remain with all physical outputs interlocked off unless an operator explicitly completes Pre-flight and two-step arming.

## 1. Verify Draft Pre-Release Assets & SHA-256 Checksums

Confirm the GitHub Release page for the `v*-preview*` tag is marked **Draft** and **Pre-release** (never published automatically) and attaches all **7** expected files:

| Asset | Target | Install & Launch Smoke |
| --- | --- | --- |
| `StageForge-<version>-win-x64-setup.exe` | Windows 10/11 (x64 NSIS installer) | [ ] Installed, launched & exited cleanly |
| `StageForge-<version>-win-x64-portable.exe` | Windows 10/11 (x64 standalone portable) | [ ] Launched & exited cleanly |
| `StageForge-<version>-mac-arm64.dmg` | macOS Apple Silicon (`arm64` disk image) | [ ] Mounted, copied, launched & quit cleanly |
| `StageForge-<version>-mac-arm64.zip` | macOS Apple Silicon (`arm64` app archive) | [ ] Extracted, launched & quit cleanly |
| `StageForge-<version>-mac-x64.dmg` | macOS Intel / Rosetta 2 (`x64` disk image) | [ ] Mounted, copied, launched & quit cleanly |
| `StageForge-<version>-mac-x64.zip` | macOS Intel / Rosetta 2 (`x64` app archive) | [ ] Extracted, launched & quit cleanly |
| `SHA256SUMS.txt` | SHA-256 digests for all 6 installers | [ ] Checksums verified before launch |

### Verify `SHA256SUMS.txt` before opening any installer

- **Windows (PowerShell):**
  ```powershell
  Get-Content .\SHA256SUMS.txt
  Get-FileHash -Algorithm SHA256 .\StageForge-*-win-x64-*.exe | Format-List Hash, Path
  ```
  *(Or in Git Bash: `sha256sum -c --ignore-missing SHA256SUMS.txt`.)*
- **macOS (Terminal, from the download folder):**
  ```sh
  shasum -a 256 -c --ignore-missing SHA256SUMS.txt
  ```
  *(Omit `--ignore-missing` when all 6 installers are in the same folder.)*

### Unsigned / ad-hoc preview OS prompts

Preview lane builds (`v*-preview*`) are intentionally unsigned on Windows (`signExecutable: false`) and ad-hoc signed without Apple notarization on macOS (`identity: '-'`):

- **Windows SmartScreen:** Click **More info → Run anyway**.
- **macOS Gatekeeper:** After the initial unverified-developer prompt (**Done**), open **System Settings → Privacy & Security** and click **Open Anyway** next to StageForge *(on macOS 14 Sonoma and earlier, Control-click **StageForge.app → Open** also works)*.

## 2. Core Functional & Safety Interlock Smoke Checklist

Complete every step below on **Windows (x64)** and **macOS (`arm64`, plus `x64` on Intel or under Rosetta 2)**:

- [ ] **1. Open the app**
  - Launch **StageForge**.
  - Confirm the main window opens without crash dialogs, blank white screens, or missing-asset errors.
  - Confirm the 3D WebGL2 stage initializes behind the **Start a Show** dialog (`STAGEFORGE 3D STUDIO`), including the rig telemetry strip and the notice: *"Physical DMX/laser outputs default OFF on every launch."*

- [ ] **2. Open a show**
  - Click **Open Show…** in **Start a Show** (or use **File → Open show or rig…**, `Ctrl+O` on Windows / `⌘O` on macOS).
  - Open a `.sfshow`, `.stageforge.show.json`, or `.stageforge.zip` show file.
  - Confirm the stage geometry, fixtures, and cue list load cleanly with zero error dialogs.

- [ ] **3. Open the desk**
  - If **Start a Show** is still open, click **Enter Live Stage** or **Close** (`Esc`); if Cinema mode (`H`) is active, click **Show desk** (or press `H`) to reveal the bottom lighting desk.
  - Step through the bottom console tabs (**Show cues**, **Lighting**, **Lasers**, **Motors & FX**, **Cameras**) and move faders (`MAST`, `BEAM`, `WASH`) or trigger cues. Confirm the 3D viewport responds smoothly.

- [ ] **4. Play the demo**
  - Choose **File → New show** (`Ctrl+N` / `⌘N`) so the clean default stage is active and the top transport button reads **Play demo** *(shows with linked audio files display **Play track** or **Live input** instead)*.
  - Click **Play demo** in the top transport bar.
  - Confirm demo audio plays and the two-bar dark opening transitions into synchronized 3D lighting cues, LED wall visuals, and motorized truss movement.
  - Click **Pause** and resume playback to confirm transport clock stability.

- [ ] **5. Confirm DMX, Art-Net and sACN output stay interlocked off**
  - Confirm **no red `LIVE` output badge** appears in the top-right corner of the window at any point during launch, show open, desk edits, or demo playback *(distinct from the `DMX512 LIVE MONITOR` drawer title)*.
  - Choose **Help → Copy Diagnostics Report** (or **Help → About StageForge → Copy Diagnostics**), paste into a text editor, and verify every main-process network/output service reports `off`:
    ```text
    Native Services: DMX=off, ShowControl=off, ArtNetRx=off, PSN=off, MVRx=off, AIBridge=off
    ```
  - Open **Pro Tools & I/O → DMX monitor** in the top bar *(or click **DMX** directly if **Full toolbar** / **Full studio bar** is enabled in **Display & safety**)*:
    - Confirm the **`OUTPUT`** header pill reads **`OFF`**.
    - On a fresh profile, confirm **`Advanced: live output to real lights (experimental)`** is collapsed by default.
    - Expand **`Advanced: live output to real lights (experimental)`** and inspect **sACN**, **Art-Net 4**, and **USB Pro** (renderer Web Serial): confirm all three transports are idle/off (no packets or serial frames transmitted) and **Arm output** / **Go live** remain interlocked (cannot go live without running Pre-flight, resolving/acknowledging checks, and completing two-step arming). **Do not enable live output**; collapse the section again.
    - Confirm **Art-Net input** (and **sACN (IPv4 unicast)** input mode) also starts stopped/off by default.

- [ ] **6. Save a show and quit**
  - Make a visible change to the show (for example, adjust a lighting look or store/rename a cue in **Show cues → Edit cue list**).
  - Save a desktop show archive using **File → Save As (.sfshow)…** (`Ctrl+Shift+S` / `⌘⇧S`) and confirm the `Saved <name>.sfshow.` toast appears *(use `.sfshow` rather than **File → Save show as…** JSON export so the desktop document session records the file in **Recent Shows** / **Open Recent**)*.
  - Quit the app cleanly:
    - **Windows:** **File → Exit** (or `Alt+F4`).
    - **macOS:** **StageForge → Quit StageForge** (or `⌘Q`).
  - Confirm the window closes promptly with no hanging background process or crash dialog.

- [ ] **7. Reopen the saved show**
  - Relaunch **StageForge**.
  - Reopen the `.sfshow` file saved in step 6 via **Recent Shows** in **Start a Show**, **File → Open Recent**, **File → Open show or rig…**, or (on the Windows NSIS-installed build and macOS) double-clicking the saved `.sfshow` file in File Explorer / Finder *(the standalone Windows portable `.exe` does not register OS file associations; reopen from **Recent Shows** or **File → Open show or rig…** there)*.
  - Confirm your saved rig, cues, and edits restore accurately.
  - Confirm **no red `LIVE` output badge** appears on reopen, the **`OUTPUT`** pill in **Pro Tools & I/O → DMX monitor** still reads **`OFF`**, and **Help → Copy Diagnostics Report** again verifies `Native Services: DMX=off, ShowControl=off, ArtNetRx=off, PSN=off, MVRx=off, AIBridge=off`.
