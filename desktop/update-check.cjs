const RELEASES_API_URL = 'https://api.github.com/repos/LeandroStanger/Extrator-de-Links-de-Video-do-YouTube/releases?per_page=100';
const RELEASE_DOWNLOAD_PREFIX = '/LeandroStanger/Extrator-de-Links-de-Video-do-YouTube/releases/download/';

function parseVersion(value) {
  const match = String(value || '').match(
    /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/
  );
  if (!match) return null;
  return {
    numbers: match.slice(1, 4).map(Number),
    prerelease: match[4] ? match[4].split('.') : null,
  };
}

function compareVersions(left, right) {
  const first = parseVersion(left);
  const second = parseVersion(right);
  if (!first || !second) {
    throw new TypeError('As versões precisam seguir o formato semântico X.Y.Z.');
  }

  for (let index = 0; index < first.numbers.length; index += 1) {
    if (first.numbers[index] !== second.numbers[index]) {
      return Math.sign(first.numbers[index] - second.numbers[index]);
    }
  }

  if (!first.prerelease && !second.prerelease) return 0;
  if (!first.prerelease) return 1;
  if (!second.prerelease) return -1;

  const count = Math.max(first.prerelease.length, second.prerelease.length);
  for (let index = 0; index < count; index += 1) {
    const firstIdentifier = first.prerelease[index];
    const secondIdentifier = second.prerelease[index];
    if (firstIdentifier === undefined) return -1;
    if (secondIdentifier === undefined) return 1;
    if (firstIdentifier === secondIdentifier) continue;

    const firstIsNumeric = /^\d+$/.test(firstIdentifier);
    const secondIsNumeric = /^\d+$/.test(secondIdentifier);
    if (firstIsNumeric && secondIsNumeric) {
      return Math.sign(Number(firstIdentifier) - Number(secondIdentifier));
    }
    if (firstIsNumeric !== secondIsNumeric) return firstIsNumeric ? -1 : 1;
    return firstIdentifier < secondIdentifier ? -1 : 1;
  }
  return 0;
}

function versionFromTag(tag) {
  const match = String(tag || '').match(
    /(?:^|[-_])v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$/i
  );
  return match && parseVersion(match[1]) ? match[1] : null;
}

function normalizeArchitecture(architecture) {
  if (/^(arm64|aarch64)$/i.test(architecture)) return 'arm64';
  if (/^(x64|x86_64|amd64)$/i.test(architecture)) return 'x64';
  return null;
}

function isTrustedReleaseDownload(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:'
      && url.hostname === 'github.com'
      && url.pathname.startsWith(RELEASE_DOWNLOAD_PREFIX);
  } catch {
    return false;
  }
}

function getCompatibleAssets(
  release,
  platform,
  architecture,
  installedPackageType = null,
  releaseVersion = null
) {
  const arch = normalizeArchitecture(architecture);
  if (!arch || !Array.isArray(release.assets)) return [];

  let rules = [];
  if (platform === 'win32') {
    rules = [{ suffix: `-${arch}.exe`, format: 'Windows installer', type: 'nsis' }];
  } else if (platform === 'darwin') {
    rules = [{ suffix: `-macOS-${arch}.dmg`, format: 'macOS disk image', type: 'dmg' }];
  } else if (platform === 'linux') {
    const linuxArchitecture = arch === 'arm64' ? 'aarch64' : 'x86_64';
    rules = [
      {
        suffix: `-${arch === 'arm64' ? 'arm64' : 'x86_64'}.AppImage`,
        format: 'AppImage',
        type: 'appimage',
      },
      { suffix: `-${linuxArchitecture}.flatpak`, format: 'Flatpak', type: 'flatpak' },
      {
        suffix: `-${arch === 'arm64' ? 'arm64' : 'amd64'}.deb`,
        format: 'DEB/APT',
        type: 'deb',
      },
      { suffix: `-${linuxArchitecture}.rpm`, format: 'RPM/DNF', type: 'rpm' },
      {
        suffix: `-${arch === 'arm64' ? 'aarch64' : 'x64'}.pacman`,
        format: 'Pacman',
        type: 'pacman',
      },
    ];
  }

  return rules.flatMap(({ suffix, format, type }) => {
    if (installedPackageType && type !== installedPackageType) return [];
    const asset = release.assets.find(candidate =>
      String(candidate.name || '').toLowerCase().endsWith(suffix.toLowerCase())
      && (!releaseVersion
        || String(candidate.name || '').startsWith(
          `extrator-de-links-de-video-do-youtube-${releaseVersion}-`
        ))
      && isTrustedReleaseDownload(candidate.browser_download_url)
    );
    return asset ? [{
      name: asset.name,
      downloadUrl: asset.browser_download_url,
      format,
      type,
    }] : [];
  });
}

async function checkForUpdates({
  currentVersion,
  platform,
  architecture,
  installedPackageType = null,
  fetchImpl = globalThis.fetch,
  signal,
}) {
  if (!parseVersion(currentVersion)) {
    throw new TypeError('A versão instalada do aplicativo não é válida.');
  }
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('A verificação de atualização precisa de uma função fetch.');
  }

  const requestSignal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
    : AbortSignal.timeout(15000);
  const response = await fetchImpl(RELEASES_API_URL, {
    cache: 'no-store',
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Extrator-de-Links-de-Video-do-YouTube',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    signal: requestSignal,
  });
  if (!response.ok) {
    throw new Error(`A consulta ao GitHub falhou (HTTP ${response.status}).`);
  }

  const releases = await response.json();
  if (!Array.isArray(releases)) {
    throw new TypeError('A resposta do GitHub não contém uma lista de versões.');
  }
  const publishedReleases = releases
    .filter(release => !release.draft && !release.prerelease)
    .map(release => ({ release, version: versionFromTag(release.tag_name) }))
    .filter(candidate => candidate.version)
    .sort((left, right) => compareVersions(right.version, left.version));
  const latest = publishedReleases[0];
  if (!latest) {
    throw new Error('O repositório não possui uma versão publicada compatível.');
  }

  const versionComparison = compareVersions(latest.version, currentVersion);
  return {
    currentVersion,
    latestVersion: latest.version,
    hasUpdate: versionComparison > 0,
    currentIsNewer: versionComparison < 0,
    releaseName: String(latest.release.name || latest.version),
    releaseNotes: String(latest.release.body || ''),
    assets: getCompatibleAssets(
      latest.release,
      platform,
      architecture,
      installedPackageType,
      latest.version
    ),
    installedPackageType,
  };
}

module.exports = {
  checkForUpdates,
  compareVersions,
  getCompatibleAssets,
  isTrustedReleaseDownload,
  versionFromTag,
};
