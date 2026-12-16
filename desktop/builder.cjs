'use strict';

const isSignedRelease = process.env.STAGEFORGE_RELEASE_SIGNED === '1';

// DL16: Fail closed when building a public signed release without signing credentials.
if (isSignedRelease) {
  if (process.platform === 'win32') {
    if (!process.env.WIN_CSC_LINK && !process.env.CSC_LINK) {
      throw new Error('STAGEFORGE_RELEASE_SIGNED=1 on Windows requires WIN_CSC_LINK or CSC_LINK.');
    }
  } else if (process.platform === 'darwin') {
    if (!process.env.CSC_LINK) {
      throw new Error('STAGEFORGE_RELEASE_SIGNED=1 on macOS requires CSC_LINK (Developer ID Application certificate).');
    }
    const hasAppleId = Boolean(process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID);
    const hasApiKey = Boolean(process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER);
    if (!hasAppleId && !hasApiKey) {
      throw new Error('STAGEFORGE_RELEASE_SIGNED=1 on macOS requires Apple notarization credentials.');
    }
  }
}

module.exports = {
  appId: 'io.github.jbrick2070.stageforge',
  productName: 'StageForge',
  electronVersion: require('../package.json').devDependencies.electron,
  directories: {
    app: 'desktop/build/app',
    buildResources: 'desktop/resources',
    output: 'desktop/build/release',
  },
  asar: true,
  files: ['**/*'],
  // Vite already bundles the renderer and the app has no runtime node_modules. Without this,
  // electron-builder falls back to the repo root (desktop/build/app declares no dependencies) and
  // packs every root production dependency into app.asar. Resolving false also skips npm rebuild.
  beforeBuild: async () => false,
  // DL14: Register .sfshow as primary association and .mvr as alternate/opt-in handler (never hijack .zip or .json).
  fileAssociations: [
    {
      ext: 'sfshow',
      name: 'StageForge Show',
      description: 'StageForge 3D Show Bundle',
      role: 'Editor',
      rank: 'Owner',
    },
    {
      ext: 'mvr',
      name: 'My Virtual Rig Scene',
      description: 'MVR Lighting Scene (DIN SPEC 15801)',
      role: 'Editor',
      rank: 'Alternate',
    },
  ],
  win: {
    target: [
      { target: 'nsis', arch: ['x64'] },
      { target: 'portable', arch: ['x64'] },
    ],
    icon: 'desktop/resources/icon.png',
    artifactName: 'StageForge-${version}-win-${arch}.${ext}',
    signExecutable: isSignedRelease,
  },
  nsis: {
    artifactName: 'StageForge-${version}-win-${arch}-setup.${ext}',
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'StageForge 3D',
  },
  portable: {
    artifactName: 'StageForge-${version}-win-${arch}-portable.${ext}',
  },
  mac: {
    target: [
      { target: 'dmg', arch: ['arm64', 'x64'] },
      { target: 'zip', arch: ['arm64', 'x64'] },
    ],
    icon: 'desktop/resources/icon.png',
    category: 'public.app-category.music',
    artifactName: 'StageForge-${version}-mac-${arch}.${ext}',
    identity: isSignedRelease ? undefined : '-',
    hardenedRuntime: isSignedRelease,
    gatekeeperAssess: false,
    entitlements: 'desktop/entitlements.mac.plist',
    entitlementsInherit: 'desktop/entitlements.mac.plist',
    notarize: isSignedRelease,
    extendInfo: {
      NSMicrophoneUsageDescription: 'StageForge uses microphone input when you select live audio for your show.',
      NSCameraUsageDescription: 'StageForge uses camera input when you select a live camera feed for your stage screens.',
      NSLocalNetworkUsageDescription: 'StageForge uses your local network only when you enable Art-Net, sACN, OSC, PosiStageNet, or MVR-xchange lighting protocols.',
    },
  },
  dmg: {
    title: 'StageForge ${version}',
  },
};
