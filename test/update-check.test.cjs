const assert = require('node:assert/strict');
const test = require('node:test');
const {
  checkForUpdates,
  compareVersions,
  getCompatibleAssets,
  isTrustedReleaseDownload,
  versionFromTag,
} = require('../desktop/update-check.cjs');

const releaseAsset = name => ({
  name,
  browser_download_url: `https://github.com/LeandroStanger/Extrator-de-Links-de-Video-do-YouTube/releases/download/test/${name}`,
});

test('compara versões estáveis e pré-lançamentos', () => {
  assert.equal(compareVersions('1.0.0', '1.0.0-rc.1'), 1);
  assert.equal(compareVersions('1.2.0', '1.1.9'), 1);
  assert.equal(compareVersions('1.0.0-beta.2', '1.0.0-beta.11'), -1);
  assert.equal(versionFromTag('extrator-de-links-v1.2.3'), '1.2.3');
});

test('seleciona somente instaladores compatíveis e URLs oficiais', () => {
  const release = {
    assets: [
      releaseAsset('extrator-1.0.1-x86_64.AppImage'),
      releaseAsset('extrator-1.0.1-arm64.AppImage'),
      releaseAsset('extrator-1.0.1-x64.exe'),
      releaseAsset('extrator-1.0.1-macOS-arm64.dmg'),
      {
        name: 'extrator-1.0.1-x64.exe',
        browser_download_url: 'https://example.com/installer.exe',
      },
    ],
  };

  assert.deepEqual(
    getCompatibleAssets(release, 'linux', 'x64').map(asset => asset.name),
    ['extrator-1.0.1-x86_64.AppImage']
  );
  assert.deepEqual(
    getCompatibleAssets(release, 'win32', 'x64').map(asset => asset.name),
    ['extrator-1.0.1-x64.exe']
  );
  assert.equal(getCompatibleAssets(release, 'win32', 'x64')[0].type, 'nsis');
  assert.equal(getCompatibleAssets(release, 'darwin', 'arm64')[0].type, 'dmg');
  assert.equal(
    isTrustedReleaseDownload('https://github.com/LeandroStanger/Extrator-de-Links-de-Video-do-YouTube/releases/download/v1/file.exe'),
    true
  );
  assert.equal(isTrustedReleaseDownload('https://example.com/file.exe'), false);
});

test('limita as atualizações Linux ao formato do gerenciador que instalou o aplicativo', () => {
  const release = {
    assets: [
      releaseAsset('extrator-de-links-de-video-do-youtube-1.3.2-x86_64.AppImage'),
      releaseAsset('extrator-de-links-de-video-do-youtube-1.3.2-x86_64.flatpak'),
      releaseAsset('extrator-de-links-de-video-do-youtube-1.3.2-amd64.deb'),
      releaseAsset('extrator-de-links-de-video-do-youtube-1.3.2-x86_64.rpm'),
      releaseAsset('extrator-de-links-de-video-do-youtube-1.3.2-x64.pacman'),
    ],
  };

  assert.deepEqual(
    getCompatibleAssets(release, 'linux', 'x64', 'pacman').map(asset => asset.format),
    ['Pacman']
  );
  assert.deepEqual(
    getCompatibleAssets(release, 'linux', 'x64', 'deb').map(asset => asset.format),
    ['DEB/APT']
  );
  assert.deepEqual(
    getCompatibleAssets(release, 'linux', 'x64', 'pacman', '1.3.1'),
    []
  );
});

test('seleciona a versão e a arquitetura exatas para cada pacote desktop', () => {
  const version = '1.3.2';
  const suffixes = {
    x64: {
      appimage: '-x86_64.AppImage',
      flatpak: '-x86_64.flatpak',
      deb: '-amd64.deb',
      rpm: '-x86_64.rpm',
      pacman: '-x64.pacman',
      nsis: '-x64.exe',
    },
    arm64: {
      appimage: '-arm64.AppImage',
      flatpak: '-aarch64.flatpak',
      deb: '-arm64.deb',
      rpm: '-aarch64.rpm',
      pacman: '-aarch64.pacman',
      nsis: '-arm64.exe',
    },
  };
  const assets = Object.entries(suffixes).flatMap(([, packageTypes]) =>
    Object.values(packageTypes).map(suffix =>
      releaseAsset(`extrator-de-links-de-video-do-youtube-${version}${suffix}`)
    )
  );
  const release = { assets };

  for (const [architecture, packageTypes] of Object.entries(suffixes)) {
    for (const [packageType, suffix] of Object.entries(packageTypes)) {
      const platform = packageType === 'nsis' ? 'win32' : 'linux';
      const expectedName = `extrator-de-links-de-video-do-youtube-${version}${suffix}`;
      const compatible = getCompatibleAssets(
        release,
        platform,
        architecture,
        packageType === 'nsis' ? null : packageType,
        version
      );
      assert.deepEqual(compatible.map(asset => asset.name), [expectedName]);
      assert.deepEqual(
        getCompatibleAssets(
          release,
          platform,
          architecture,
          packageType === 'nsis' ? null : packageType,
          '1.3.1'
        ),
        []
      );
    }
  }
});

test('identifica a release estável mais recente e ignora rascunhos e pré-lançamentos', async () => {
  let requestedUrl;
  const result = await checkForUpdates({
    currentVersion: '1.0.0',
    platform: 'linux',
    architecture: 'x64',
    fetchImpl: async url => {
      requestedUrl = url;
      return {
        ok: true,
        json: async () => [
          { draft: true, tag_name: 'extrator-v9.0.0', assets: [] },
          {
            draft: false,
            prerelease: true,
            tag_name: 'extrator-de-links-v1.2.0-rc.1',
            assets: [releaseAsset('extrator-1.2.0-x86_64.AppImage')],
          },
          {
            draft: false,
            prerelease: false,
            tag_name: 'extrator-de-links-v1.1.0',
            name: 'Extrator 1.1',
            body: 'Correções e melhorias',
            assets: [releaseAsset('extrator-de-links-de-video-do-youtube-1.1.0-x86_64.AppImage')],
          },
        ],
      };
    },
  });

  assert.match(requestedUrl, /api\.github\.com\/repos\/LeandroStanger\/Extrator-de-Links-de-Video-do-YouTube\/releases/);
  assert.equal(result.latestVersion, '1.1.0');
  assert.equal(result.hasUpdate, true);
  assert.equal(result.currentIsNewer, false);
  assert.equal(result.releaseName, 'Extrator 1.1');
  assert.deepEqual(result.assets.map(asset => asset.name), [
    'extrator-de-links-de-video-do-youtube-1.1.0-x86_64.AppImage',
  ]);
});

test('não informa que há atualização quando a versão instalada está à frente da publicação', async () => {
  const result = await checkForUpdates({
    currentVersion: '1.3.1',
    platform: 'linux',
    architecture: 'x64',
    fetchImpl: async () => ({
      ok: true,
      json: async () => [{
        draft: false,
        tag_name: 'extrator-de-links-v1.0.0',
        assets: [],
      }],
    }),
  });

  assert.equal(result.hasUpdate, false);
  assert.equal(result.currentIsNewer, true);
});

test('cancela a consulta de atualizações quando o sinal recebido é abortado', async () => {
  const controller = new AbortController();
  let requestSignal;
  const check = checkForUpdates({
    currentVersion: '1.0.0',
    platform: 'linux',
    architecture: 'x64',
    signal: controller.signal,
    fetchImpl: (_url, options) => new Promise((_resolve, reject) => {
      requestSignal = options.signal;
      requestSignal.addEventListener('abort', () => reject(requestSignal.reason), { once: true });
    }),
  });

  controller.abort();

  await assert.rejects(check, error => error.name === 'AbortError');
  assert.equal(requestSignal.aborted, true);
});
