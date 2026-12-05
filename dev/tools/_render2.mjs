import { renderPage, writePreview } from './ui-preview.mjs'
const cfg = {
  testMode: false, uiStyle: 'new', themeId: 'mist', themePrimary: '', themeAccent: '',
  showInSettings: true, showInSidebar: true, showInPluginsTab: true, showModpackMarket: true,
  showSubplugins: true, showAnnotate: true, showPluginTree: true,
  scanBeforeInstall: true, blockHighRisk: true, applyPackedConfig: true, enableOnInstall: false,
  maxPackBytes: 268435456, maxDownloadBytes: 134217728, maxFileBytes: 67108864, maxMetadataBytes: 67108864,
  netTimeoutSeconds: 20, netRetries: 0, curlFallback: true, licenseAllow: [], allowHosts: [], registries: [],
}
const status = {
  dshVersion: '0.3.0', installed: [], pluginVersion: '0.3.0', uiStyle: 'new', theme: null, themePresets: [],
  subplugins: [], placements: { sidebar: true, settings: true, plugins: true },
  groups: { groups: ['我的组'], ungrouped: 0, source: 'market' },
  paths: { profile: 'C:/Users/ADMIN/.dsh/profiles/desktop', packs: 'C:/Users/ADMIN/.dsh/dsh-modpack/packs', state: 'C:/Users/ADMIN/.dsh/dsh-modpack' },
  config: cfg, market: { present: true, version: '1.86.0' }, counts: { installed: 18 },
}
console.log(writePreview(renderPage({ panel: 'Home', props: { status, themeOn: true, surface: 'sidebar' }, themeId: 'mist' }), 'C:/Users/ADMIN/mockups/live-home-mist.html'))
