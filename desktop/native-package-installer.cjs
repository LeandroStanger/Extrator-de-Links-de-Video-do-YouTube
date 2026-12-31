const fs = require('node:fs');
const fsPromises = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { Transform, Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { isTrustedReleaseDownload } = require('./update-check.cjs');

const MAX_UPDATE_ASSET_SIZE = 512 * 1024 * 1024;

const PACKAGE_OWNER_QUERIES = [
  { command: 'pacman', args: filePath => ['-Qo', '--', filePath], type: 'pacman' },
  { command: 'dpkg-query', args: filePath => ['-S', filePath], type: 'deb' },
  { command: 'rpm', args: filePath => ['-qf', '--', filePath], type: 'rpm' },
];

function runCommand(command, args) {
  return spawnSync(command, args, {
    encoding: 'utf8',
    timeout: 3000,
    windowsHide: true,
  });
}

function detectInstalledPackageType({
  platform = process.platform,
  env = process.env,
  executablePaths = [process.execPath],
  run = runCommand,
} = {}) {
  if (platform !== 'linux') return null;
  if (env.APPIMAGE) return 'appimage';
  if (env.FLATPAK_ID) return 'flatpak';

  for (const filePath of [...new Set(executablePaths.filter(Boolean))]) {
    for (const query of PACKAGE_OWNER_QUERIES) {
      const result = run(query.command, query.args(filePath));
      if (result.status === 0) return query.type;
      if (result.error && result.error.code !== 'ENOENT') {
        console.warn(`[Updater] Não foi possível consultar ${query.command}.`, result.error);
      }
    }
  }

  return null;
}

function getPacmanInstallCommand(packagePath) {
  if (
    typeof packagePath !== 'string'
    || !path.isAbsolute(packagePath)
    || path.extname(packagePath).toLowerCase() !== '.pacman'
  ) {
    throw new TypeError('O pacote Pacman precisa ser um arquivo .pacman com caminho absoluto.');
  }

  return {
    command: 'pkexec',
    args: ['pacman', '-U', '--noconfirm', packagePath],
  };
}

function getFlatpakInstallScope(packageId, {
  run = runCommand,
  homeDirectory = os.homedir(),
} = {}) {
  if (typeof packageId !== 'string' || !/^[A-Za-z0-9._-]+$/.test(packageId)) {
    throw new TypeError('O identificador do Flatpak instalado não é válido.');
  }
  const result = run('flatpak', ['info', '--show-location', packageId]);
  const location = result.status === 0 ? result.stdout.trim() : '';
  if (!path.isAbsolute(location)) {
    throw new Error('Não foi possível identificar o escopo da instalação Flatpak existente.');
  }
  const userInstallRoot = path.resolve(homeDirectory, '.local', 'share', 'flatpak');
  const resolvedLocation = path.resolve(location);
  return resolvedLocation === userInstallRoot
    || resolvedLocation.startsWith(`${userInstallRoot}${path.sep}`)
    ? 'user'
    : 'system';
}

function getLinuxInstallCommand(type, packagePath, {
  run = runCommand,
  env = process.env,
  homeDirectory = os.homedir(),
} = {}) {
  if (typeof packagePath !== 'string' || !path.isAbsolute(packagePath)) {
    throw new TypeError('O pacote precisa ter um caminho absoluto.');
  }

  if (type === 'pacman') return getPacmanInstallCommand(packagePath);
  if (type === 'deb' && path.extname(packagePath).toLowerCase() === '.deb') {
    return {
      command: 'pkexec',
      args: ['apt-get', 'install', '-y', '--', packagePath],
    };
  }
  if (type === 'rpm' && path.extname(packagePath).toLowerCase() === '.rpm') {
    const packageManager = ['dnf', 'dnf5', 'zypper', 'yum'].find(candidate =>
      run(candidate, ['--version']).status === 0
    );
    if (!packageManager) {
      throw new Error('Não foi encontrado DNF, Zypper nem YUM para instalar o pacote RPM.');
    }
    return {
      command: 'pkexec',
      args: packageManager === 'dnf'
        || packageManager === 'dnf5'
        ? [packageManager, 'install', '-y', '--', packagePath]
        : packageManager === 'zypper'
          ? ['zypper', '--non-interactive', 'install', packagePath]
          : ['yum', 'install', '-y', packagePath],
    };
  }
  if (type === 'flatpak' && path.extname(packagePath).toLowerCase() === '.flatpak') {
    const useHostFlatpak = Boolean(env.FLATPAK_ID);
    const runFlatpakCommand = useHostFlatpak
      ? (command, args) => run('flatpak-spawn', ['--host', command, ...args])
      : run;
    const scope = getFlatpakInstallScope(env.FLATPAK_ID, {
      run: runFlatpakCommand,
      homeDirectory,
    });
    const args = ['install', `--${scope}`, '--or-update', '--noninteractive', '--bundle', packagePath];
    const command = scope === 'system'
      ? ['pkexec', 'flatpak', ...args]
      : ['flatpak', ...args];
    return useHostFlatpak
      ? { command: 'flatpak-spawn', args: ['--host', ...command] }
      : scope === 'system'
        ? { command: 'pkexec', args: ['flatpak', ...args] }
        : { command: 'flatpak', args };
  }

  throw new TypeError('O formato ou o caminho do pacote Linux não é compatível.');
}

function runInstallCommand(command, args, spawnProcess = spawn) {
  return new Promise((resolve, reject) => {
    let stderr = '';
    const installer = spawnProcess(command, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });
    installer.stderr.setEncoding('utf8');
    installer.stderr.on('data', chunk => {
      stderr = (stderr + chunk).slice(-4000);
    });
    installer.once('error', reject);
    installer.once('close', (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }
      if (code === 126) {
        reject(new Error('A autorização do sistema foi cancelada ou recusada.'));
        return;
      }
      reject(new Error(
        stderr.trim()
          || (signal
            ? `A instalação foi interrompida (${signal}).`
            : `O instalador encerrou com o código ${code ?? 'desconhecido'}.`)
      ));
    });
  });
}

function getExpectedReleaseAssetName(type, version, architecture) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new TypeError('A versão da atualização não é válida.');
  }
  const suffix = {
    pacman: { arm64: '-aarch64.pacman', x64: '-x64.pacman' },
    appimage: { arm64: '-arm64.AppImage', x64: '-x86_64.AppImage' },
    flatpak: { arm64: '-aarch64.flatpak', x64: '-x86_64.flatpak' },
    deb: { arm64: '-arm64.deb', x64: '-amd64.deb' },
    rpm: { arm64: '-aarch64.rpm', x64: '-x86_64.rpm' },
    nsis: { arm64: '-arm64.exe', x64: '-x64.exe' },
  }[type]?.[architecture];
  if (!suffix) {
    throw new TypeError('O formato ou a arquitetura da atualização não é compatível.');
  }
  return `extrator-de-links-de-video-do-youtube-${version}${suffix}`;
}

async function downloadReleaseAsset(asset, {
  type,
  format,
  expectedName,
  tempDirectory,
  fetchImpl = globalThis.fetch,
  onProgress = () => {},
} = {}) {
  if (
    asset?.type !== type
    || asset?.format !== format
    || asset.name !== expectedName
    || !isTrustedReleaseDownload(asset.downloadUrl)
  ) {
    throw new TypeError('O arquivo da atualização não é confiável ou compatível.');
  }
  if (!tempDirectory || !path.isAbsolute(tempDirectory)) {
    throw new TypeError('O diretório temporário do instalador precisa ser absoluto.');
  }
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('O download da atualização precisa de uma função fetch.');
  }

  const response = await fetchImpl(asset.downloadUrl, {
    headers: { Accept: 'application/octet-stream' },
    signal: AbortSignal.timeout(300000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`O download da atualização falhou (HTTP ${response.status}).`);
  }

  let finalUrl;
  try {
    finalUrl = new URL(response.url);
  } catch {
    await response.body?.cancel();
    throw new Error('O download não retornou uma URL válida.');
  }
  if (
    finalUrl.protocol !== 'https:'
    || ![
      'github.com',
      'objects.githubusercontent.com',
      'release-assets.githubusercontent.com',
    ].includes(finalUrl.hostname)
  ) {
    await response.body?.cancel();
    throw new Error('O download foi redirecionado para um endereço não confiável.');
  }
  if (!response.body) {
    throw new Error('O download da atualização não retornou um arquivo.');
  }

  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > MAX_UPDATE_ASSET_SIZE) {
    await response.body.cancel();
    throw new Error('O pacote baixado excede o tamanho máximo permitido.');
  }

  const temporaryDirectory = await fsPromises.mkdtemp(
    path.join(tempDirectory, 'extrator-update-')
  );
  const assetPath = path.join(temporaryDirectory, expectedName);
  let downloadedBytes = 0;
  try {
    const sizeLimiter = new Transform({
      transform(chunk, _encoding, callback) {
        downloadedBytes += chunk.length;
        if (downloadedBytes > MAX_UPDATE_ASSET_SIZE) {
          callback(new Error('O pacote baixado excede o tamanho máximo permitido.'));
          return;
        }
        onProgress({
          downloadedBytes,
          totalBytes: contentLength,
          percent: contentLength > 0
            ? Math.min(100, Math.floor((downloadedBytes / contentLength) * 100))
            : null,
        });
        callback(null, chunk);
      },
    });
    await pipeline(
      Readable.fromWeb(response.body),
      sizeLimiter,
      fs.createWriteStream(assetPath, { flags: 'wx', mode: 0o600 })
    );
    if (downloadedBytes === 0) {
      throw new Error('O arquivo baixado está vazio.');
    }
    return { temporaryDirectory, assetPath };
  } catch (error) {
    await fsPromises.rm(temporaryDirectory, { recursive: true, force: true });
    throw error;
  }
}

async function downloadPackageUpdate(asset, version, type, {
  architecture = process.arch,
  tempDirectory,
  fetchImpl = globalThis.fetch,
  onProgress,
} = {}) {
  const formats = {
    pacman: 'Pacman',
    appimage: 'AppImage',
    flatpak: 'Flatpak',
    deb: 'DEB/APT',
    rpm: 'RPM/DNF',
    nsis: 'Windows installer',
  };
  const format = formats[type];
  if (!format) {
    throw new TypeError('O formato da atualização não é compatível.');
  }
  const expectedName = getExpectedReleaseAssetName(type, version, architecture);
  const downloaded = await downloadReleaseAsset(asset, {
    type,
    format,
    expectedName,
    tempDirectory,
    fetchImpl,
    onProgress,
  });
  return { ...downloaded, asset, version, type, architecture };
}

function assertDownloadedPackage(downloaded, type, version, architecture) {
  const expectedName = getExpectedReleaseAssetName(type, version, architecture);
  if (
    downloaded?.type !== type
    || downloaded.version !== version
    || downloaded.architecture !== architecture
    || downloaded.asset?.name !== expectedName
    || !path.isAbsolute(downloaded.temporaryDirectory || '')
    || downloaded.assetPath !== path.join(downloaded.temporaryDirectory, expectedName)
  ) {
    throw new TypeError('O pacote de atualização baixado não é válido.');
  }
  return downloaded.assetPath;
}

async function installPacmanUpdate(downloaded, {
  architecture = process.arch,
  spawnProcess = spawn,
} = {}) {
  const packagePath = assertDownloadedPackage(
    downloaded,
    'pacman',
    downloaded?.version,
    architecture
  );
  const { command, args } = getLinuxInstallCommand('pacman', packagePath);
  await runInstallCommand(command, args, spawnProcess);
}

async function installLinuxPackageUpdate(downloaded, type, {
  architecture = process.arch,
  spawnProcess = spawn,
  run = runCommand,
  env = process.env,
  homeDirectory = os.homedir(),
} = {}) {
  const packagePath = assertDownloadedPackage(
    downloaded,
    type,
    downloaded?.version,
    architecture
  );
  const { command, args } = getLinuxInstallCommand(type, packagePath, {
    run,
    env,
    homeDirectory,
  });
  await runInstallCommand(command, args, spawnProcess);
}

async function verifyAppImageArchitecture(filePath, architecture) {
  const expectedMachine = architecture === 'arm64' ? 0x00b7 : architecture === 'x64' ? 0x003e : null;
  if (expectedMachine === null) {
    throw new TypeError('A arquitetura deste AppImage não é compatível.');
  }

  const file = await fsPromises.open(filePath, 'r');
  try {
    const header = Buffer.alloc(20);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    if (
      bytesRead < header.length
      || header[0] !== 0x7f
      || header.toString('ascii', 1, 4) !== 'ELF'
      || header[4] !== 2
      || header[5] !== 1
      || header.readUInt16LE(18) !== expectedMachine
    ) {
      throw new Error('O AppImage baixado não corresponde à arquitetura instalada.');
    }
  } finally {
    await file.close();
  }
}

async function installAppImageUpdate(downloaded, {
  architecture = process.arch,
  appImagePath = process.env.APPIMAGE,
} = {}) {
  const downloadedPath = assertDownloadedPackage(
    downloaded,
    'appimage',
    downloaded?.version,
    architecture
  );
  if (!appImagePath || !path.isAbsolute(appImagePath)) {
    throw new TypeError('O caminho do AppImage instalado não está disponível.');
  }
  await verifyAppImageArchitecture(downloadedPath, architecture);
  const installedPath = await fsPromises.realpath(appImagePath);
  const installedStat = await fsPromises.stat(installedPath);
  if (!installedStat.isFile()) {
    throw new Error('O AppImage instalado não é um arquivo regular.');
  }
  const stagingPath = path.join(
    path.dirname(installedPath),
    `.${path.basename(installedPath)}.update-${randomUUID()}`
  );
  try {
    await fsPromises.copyFile(downloadedPath, stagingPath, fs.constants.COPYFILE_EXCL);
    await fsPromises.chmod(stagingPath, 0o755);
    await fsPromises.rename(stagingPath, installedPath);
  } finally {
    await fsPromises.rm(stagingPath, { force: true });
  }
}

async function startWindowsUpdate(downloaded, {
  architecture = process.arch,
  applicationPath = process.execPath,
  helperScriptPath,
  platform = process.platform,
  spawnProcess = spawn,
} = {}) {
  if (platform !== 'win32') {
    throw new Error('A instalação direta do Windows só está disponível no Windows.');
  }
  const installerPath = assertDownloadedPackage(
    downloaded,
    'nsis',
    downloaded?.version,
    architecture
  );
  if (
    !path.isAbsolute(applicationPath)
    || !path.isAbsolute(helperScriptPath || '')
  ) {
    throw new TypeError('Os caminhos do atualizador do Windows precisam ser absolutos.');
  }
  if (!fs.existsSync(helperScriptPath)) {
    throw new Error('O script auxiliar do instalador Windows não foi encontrado.');
  }

  const helper = spawnProcess('powershell.exe', [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    helperScriptPath,
    '-InstallerPath',
    installerPath,
    '-ApplicationPath',
    applicationPath,
    '-ParentProcessId',
    String(process.pid),
    '-ExpectedVersion',
    downloaded.version,
    '-TemporaryDirectory',
    downloaded.temporaryDirectory,
  ], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });

  await new Promise((resolve, reject) => {
    helper.once('error', reject);
    helper.once('spawn', resolve);
  });
  helper.unref();
}

async function cleanupDownloadedUpdate(downloaded) {
  if (
    !downloaded
    || !path.isAbsolute(downloaded.temporaryDirectory || '')
    || !path.basename(downloaded.temporaryDirectory).startsWith('extrator-update-')
  ) {
    throw new TypeError('O diretório temporário da atualização não é válido.');
  }
  await fsPromises.rm(downloaded.temporaryDirectory, { recursive: true, force: true });
}

async function downloadPacmanUpdate(asset, version, options) {
  return downloadPackageUpdate(asset, version, 'pacman', options);
}

async function downloadAppImageUpdate(asset, version, options) {
  return downloadPackageUpdate(asset, version, 'appimage', options);
}

module.exports = {
  detectInstalledPackageType,
  getPacmanInstallCommand,
  getFlatpakInstallScope,
  getLinuxInstallCommand,
  getExpectedReleaseAssetName,
  downloadPacmanUpdate,
  downloadAppImageUpdate,
  downloadPackageUpdate,
  installPacmanUpdate,
  installLinuxPackageUpdate,
  installAppImageUpdate,
  startWindowsUpdate,
  cleanupDownloadedUpdate,
};
