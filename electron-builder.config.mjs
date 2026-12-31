const developerId = process.env.MAC_SIGNING_IDENTITY;
const canNotarize = Boolean(developerId);
const AD_HOC_IDENTITY = '-';
const adHocSuffix = developerId ? '' : '.ad-hoc';

export default {
  appId: 'dev.kgeng.imm',
  productName: 'imm',
  copyright: 'Copyright © 2026 Kevin Geng',
  directories: { output: 'release.noindex', buildResources: 'build' },
  files: ['dist/**/*', 'dist-electron/**/*', 'package.json'],
  extraResources: [
    { from: 'dist-helper/photos-helper', to: 'photos-helper' },
    { from: 'dist-self-check', to: 'self-check-library' },
    { from: 'LICENSE', to: 'licenses/LICENSE.txt' },
    { from: 'THIRD_PARTY_NOTICES.md', to: 'licenses/THIRD_PARTY_NOTICES.md' },
    { from: 'node_modules/electron/dist/LICENSE', to: 'licenses/LICENSE.electron.txt' },
    { from: 'node_modules/electron/dist/LICENSES.chromium.html', to: 'licenses/LICENSES.chromium.html' },
  ],
  asar: true,
  afterPack: './scripts/harden-app.mjs',
  electronFuses: {
    runAsNode: false,
    enableCookieEncryption: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
  },
  mac: {
    category: 'public.app-category.photography',
    target: [{ target: 'dmg' }],
    artifactName: 'imm-${version}.${ext}',
    minimumSystemVersion: '13.0',
    identity: developerId ?? AD_HOC_IDENTITY,
    hardenedRuntime: true,
    notarize: canNotarize,
    entitlements: `build/entitlements${adHocSuffix}.plist`,
    entitlementsInherit: `build/entitlements${adHocSuffix}.inherit.plist`,
    extendInfo: {
      NSPhotoLibraryUsageDescription:
        'imm (iCloud Media Mover) copies the photos and videos you mark to your drive, and removes them from Photos only when you ask.',
      NSRemovableVolumesUsageDescription: 'To copy your photos and videos to the drive you choose.',
      NSNetworkVolumesUsageDescription: 'To copy your photos and videos to the network drive you choose.',
    },
  },
  dmg: { sign: false },
};
