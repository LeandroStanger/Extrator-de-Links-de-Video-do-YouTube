const { app, BrowserWindow, dialog, ipcMain, Menu, session, shell } = require('electron');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const {
  checkForUpdates,
  compareVersions,
  isTrustedReleaseDownload,
} = require('./update-check.cjs');
const {
  detectInstalledPackageType,
  downloadAppImageUpdate,
  downloadPackageUpdate,
  installAppImageUpdate,
  installLinuxPackageUpdate,
  startWindowsUpdate,
  cleanupDownloadedUpdate,
} = require('./native-package-installer.cjs');

const appDirectory = path.resolve(__dirname, '..');
const publicDirectory = path.join(appDirectory, 'public');
const serverScript = path.join(appDirectory, 'server.php');
const startupTimeoutMs = 15000;
const menuTranslations = Object.fromEntries(
  ['pt', 'en', 'es'].map((language) => [
    language,
    JSON.parse(fs.readFileSync(
      path.join(publicDirectory, 'locales', `${language}.json`),
      'utf8'
    )),
  ])
);

let phpServer;
let appUrl;
let menuLanguage = 'pt';
let downloadedUpdate;
let updateCheckAbortController;

function setApplicationMenu(language) {
  menuLanguage = language;
  const labels = menuTranslations[language];
  app.setName(labels.documentTitle);
  const menu = Menu.buildFromTemplate([
    {
      label: labels.menuFile,
      submenu: [
        { label: labels.menuClose, role: 'close' },
        { type: 'separator' },
        { label: labels.menuQuit, role: 'quit' },
      ],
    },
    {
      label: labels.menuEdit,
      submenu: [
        { label: labels.menuUndo, role: 'undo' },
        { label: labels.menuRedo, role: 'redo' },
        { type: 'separator' },
        { label: labels.menuCut, role: 'cut' },
        { label: labels.menuCopy, role: 'copy' },
        { label: labels.menuPaste, role: 'paste' },
        { type: 'separator' },
        { label: labels.menuSelectAll, role: 'selectAll' },
      ],
    },
    {
      label: labels.menuTools,
      submenu: [
        {
          label: labels.menuClearCookiesCache,
          click: () => {
            void clearCookiesAndCache();
          },
        },
      ],
    },
    {
      label: labels.menuView,
      submenu: [
        { label: labels.menuReload, role: 'reload' },
        { label: labels.menuForceReload, role: 'forceReload' },
        { label: labels.menuDevTools, role: 'toggleDevTools' },
        { type: 'separator' },
        { label: labels.menuResetZoom, role: 'resetZoom' },
        { label: labels.menuZoomIn, role: 'zoomIn' },
        { label: labels.menuZoomOut, role: 'zoomOut' },
        { type: 'separator' },
        { label: labels.menuFullscreen, role: 'togglefullscreen' },
      ],
    },
    {
      label: labels.menuWindow,
      submenu: [
        { label: labels.menuMinimize, role: 'minimize' },
        { label: labels.menuZoom, role: 'zoom' },
        { type: 'separator' },
        { label: labels.menuClose, role: 'close' },
      ],
    },
  ]);
  Menu.setApplicationMenu(menu);
}

async function clearCookiesAndCache() {
  const labels = menuTranslations[menuLanguage];
  try {
    const confirmation = await dialog.showMessageBox({
      type: 'warning',
      title: labels.menuClearCookiesCache,
      message: labels.menuClearCookiesCacheQuestion,
      detail: labels.menuClearCookiesCacheDetails,
      buttons: [labels.menuCancel, labels.menuClearCookiesCacheConfirm],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (confirmation.response !== 1) {
      return;
    }

    await session.defaultSession.clearStorageData({
      storages: ['cookies', 'cachestorage'],
    });
    await session.defaultSession.clearCache();
    await dialog.showMessageBox({
      type: 'info',
      title: labels.menuClearCookiesCache,
      message: labels.menuClearCookiesCacheSuccess,
      buttons: [labels.menuClose],
    });
  } catch (error) {
    console.error('Não foi possível limpar os cookies e o cache:', error);
    dialog.showErrorBox(
      labels.menuClearCookiesCache,
      `${labels.menuClearCookiesCacheFailed}\n${error.message}`
    );
  }
}

ipcMain.handle('app:set-menu-language', (_event, language) => {
  if (typeof language !== 'string' || !Object.hasOwn(menuTranslations, language)) {
    throw new TypeError('Idioma não suportado para os menus do aplicativo.');
  }
  setApplicationMenu(language);
});

ipcMain.handle('app:get-version', () => app.getVersion());
ipcMain.handle('app:get-update-startup-state', () => {
  const installedVersionArgument = process.argv.find(argument =>
    argument.startsWith('--update-installed=')
  );
  if (installedVersionArgument) {
    const expectedVersion = installedVersionArgument.slice('--update-installed='.length);
    return /^\d+\.\d+\.\d+$/.test(expectedVersion)
      && compareVersions(app.getVersion(), expectedVersion) === 0
      ? { status: 'installed' }
      : { status: 'failed' };
  }
  return process.argv.includes('--update-install-failed')
    ? { status: 'failed' }
    : { status: 'normal' };
});

function getInstalledPackageType() {
  return detectInstalledPackageType({
    executablePaths: [process.execPath, app.getAppPath()],
  });
}

function getUpdateContext() {
  return {
    currentVersion: app.getVersion(),
    platform: process.platform,
    architecture: process.arch,
    installedPackageType: getInstalledPackageType(),
  };
}

ipcMain.handle('app:check-for-updates', async () => {
  if (updateCheckAbortController) {
    throw new Error('Uma verificação de atualização já está em andamento.');
  }
  const controller = new AbortController();
  updateCheckAbortController = controller;
  try {
    const update = await checkForUpdates({
      ...getUpdateContext(),
      signal: controller.signal,
    });
    return { ...update, canInstallDirectly: app.isPackaged };
  } finally {
    if (updateCheckAbortController === controller) {
      updateCheckAbortController = undefined;
    }
  }
});
ipcMain.handle('app:cancel-update-check', () => {
  if (!updateCheckAbortController) return false;
  updateCheckAbortController.abort();
  return true;
});
ipcMain.handle('app:open-update-download', async (_event, downloadUrl) => {
  if (!isTrustedReleaseDownload(downloadUrl)) {
    throw new TypeError('O instalador não pertence às publicações oficiais do GitHub.');
  }
  await shell.openExternal(downloadUrl);
});
ipcMain.handle('app:download-update', async (_event, packageType) => {
  const supportedTypes = ['pacman', 'appimage', 'deb', 'rpm', 'flatpak', 'nsis'];
  if (!supportedTypes.includes(packageType)) {
    throw new TypeError('O formato da atualização não é compatível.');
  }
  if (downloadedUpdate) {
    await cleanupDownloadedUpdate(downloadedUpdate);
    downloadedUpdate = undefined;
  }

  const updateContext = getUpdateContext();
  if (!app.isPackaged) {
    throw new Error('A instalação de atualizações só está disponível no aplicativo instalado.');
  }
  const isWindowsInstaller = packageType === 'nsis';
  if (
    (isWindowsInstaller && updateContext.platform !== 'win32')
    || (!isWindowsInstaller
      && (updateContext.platform !== 'linux' || updateContext.installedPackageType !== packageType))
  ) {
    throw new Error(`O download direto não está disponível para instalações ${packageType} neste sistema.`);
  }

  const update = await checkForUpdates(updateContext);
  if (!update.hasUpdate) {
    throw new Error('Não há uma atualização mais recente para baixar.');
  }
  const asset = update.assets.find(candidate => candidate.type === packageType);
  if (!asset || !isTrustedReleaseDownload(asset.downloadUrl)) {
    throw new Error(`Não há um pacote ${packageType} compatível para a versão ${update.latestVersion}.`);
  }

  downloadedUpdate = await downloadPackageUpdate(asset, update.latestVersion, packageType, {
    architecture: process.arch,
    tempDirectory: app.getPath('temp'),
  });
  return { version: update.latestVersion };
});
ipcMain.handle('app:install-update', async () => {
  if (!downloadedUpdate) {
    throw new Error('Baixe a atualização antes de iniciar a instalação.');
  }
  if (downloadedUpdate.type === 'nsis') {
    if (process.platform !== 'win32') {
      throw new Error('O instalador Windows não pode ser executado neste sistema.');
    }
    const version = downloadedUpdate.version;
    await startWindowsUpdate(downloadedUpdate, {
      applicationPath: process.execPath,
      helperScriptPath: path.join(__dirname, 'windows-update-helper.ps1'),
    });
    downloadedUpdate = undefined;
    app.quit();
    return { version, restarting: true };
  }

  const linuxInstallers = {
    pacman: (downloaded, options) => installLinuxPackageUpdate(downloaded, 'pacman', options),
    appimage: installAppImageUpdate,
    deb: (downloaded, options) => installLinuxPackageUpdate(downloaded, 'deb', options),
    rpm: (downloaded, options) => installLinuxPackageUpdate(downloaded, 'rpm', options),
    flatpak: (downloaded, options) => installLinuxPackageUpdate(downloaded, 'flatpak', options),
  };
  const installUpdate = linuxInstallers[downloadedUpdate.type];
  if (!installUpdate) {
    throw new TypeError('O formato da atualização não possui um instalador compatível.');
  }
  return installDetectedLinuxUpdate(downloadedUpdate.type, installUpdate);
});
async function installDetectedLinuxUpdate(packageType, installUpdate) {
  const updateContext = getUpdateContext();
  if (updateContext.platform !== 'linux' || updateContext.installedPackageType !== packageType) {
    throw new Error(`A instalação direta está disponível somente para instalações ${packageType}.`);
  }
  if (!downloadedUpdate || downloadedUpdate.type !== packageType) {
    throw new Error('Baixe a atualização antes de iniciar a instalação.');
  }
  await installUpdate(downloadedUpdate, {
    architecture: process.arch,
    appImagePath: process.env.APPIMAGE,
    env: process.env,
  });
  const completedUpdate = downloadedUpdate;
  downloadedUpdate = undefined;
  try {
    await cleanupDownloadedUpdate(completedUpdate);
  } catch (error) {
    console.error('Não foi possível remover o pacote temporário da atualização:', error);
  }
  return { version: completedUpdate.version };
}

ipcMain.handle('app:restart', () => {
  app.relaunch({
    args: process.argv.slice(1).filter(argument =>
      argument !== '--updated'
      && !argument.startsWith('--update-installed=')
      && argument !== '--update-install-failed'
    ),
  });
  app.quit();
});

function findAvailablePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolve(address.port);
        }
      });
    });
  });
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function getRuntimeExecutables() {
  if (!app.isPackaged) {
    return {
      php: process.env.PHP_BIN || 'php',
      ytDlp: process.env.YT_DLP_BIN,
    };
  }

  const suffix = process.platform === 'win32' ? '.exe' : '';
  const runtimeDirectory = path.join(process.resourcesPath, 'runtimes');
  const executables = {
    php: path.join(runtimeDirectory, `php${suffix}`),
    ytDlp: path.join(runtimeDirectory, `yt-dlp${suffix}`),
  };
  for (const [name, executable] of Object.entries(executables)) {
    if (!fs.existsSync(executable)) {
      throw new Error(`O runtime empacotado "${name}" não foi encontrado: ${executable}`);
    }
  }
  return executables;
}

function openExternalUrl(url) {
  shell.openExternal(url).catch((error) => {
    console.error(`Não foi possível abrir o link externo: ${error.message}`);
  });
}

async function startPhpServer() {
  const port = await findAvailablePort();
  appUrl = `http://127.0.0.1:${port}`;
  const runtime = getRuntimeExecutables();
  const serverEnvironment = { ...process.env };
  if (runtime.ytDlp) {
    serverEnvironment.YT_DLP_BIN = runtime.ytDlp;
  }

  let startupOutput = '';
  let spawnError;
  phpServer = spawn(
    runtime.php,
    ['-S', `127.0.0.1:${port}`, '-t', publicDirectory, serverScript],
    {
      cwd: appDirectory,
      env: serverEnvironment,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );

  phpServer.stdout.setEncoding('utf8');
  phpServer.stderr.setEncoding('utf8');
  phpServer.stdout.on('data', (chunk) => {
    startupOutput = (startupOutput + chunk).slice(-4000);
  });
  phpServer.stderr.on('data', (chunk) => {
    startupOutput = (startupOutput + chunk).slice(-4000);
  });
  phpServer.once('error', (error) => {
    spawnError = error;
  });

  const deadline = Date.now() + startupTimeoutMs;
  while (Date.now() < deadline) {
    if (spawnError) {
      throw new Error(`Não foi possível iniciar o PHP: ${spawnError.message}`);
    }
    if (phpServer.exitCode !== null || phpServer.signalCode !== null) {
      throw new Error(
        `O servidor PHP encerrou durante a inicialização.${startupOutput ? `\n${startupOutput.trim()}` : ''}`
      );
    }

    try {
      const response = await fetch(`${appUrl}/health`, {
        signal: AbortSignal.timeout(1000),
      });
      if (response.ok) {
        return;
      }
    } catch {
      // O servidor ainda pode estar iniciando; a próxima tentativa verifica novamente.
    }
    await wait(200);
  }

  throw new Error(
    `O servidor PHP não respondeu dentro do prazo.${startupOutput ? `\n${startupOutput.trim()}` : ''}`
  );
}

function createWindow() {
  const packagedIconPath = path.join(process.resourcesPath, 'app-icon.png');
  const window = new BrowserWindow({
    width: 1200,
    height: 850,
    minWidth: 760,
    minHeight: 600,
    show: false,
    icon: app.isPackaged && fs.existsSync(packagedIconPath)
      ? packagedIconPath
      : path.join(publicDirectory, 'extrator-de-links-de-video-do-youtube.webp'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      openExternalUrl(url);
    }
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`${appUrl}/`)) {
      event.preventDefault();
      if (url.startsWith('https://') || url.startsWith('http://')) {
        openExternalUrl(url);
      }
    }
  });

  window.once('ready-to-show', () => window.show());
  return window.loadURL(appUrl);
}

function stopPhpServer() {
  if (phpServer && phpServer.exitCode === null && phpServer.signalCode === null) {
    phpServer.kill('SIGTERM');
  }
}

app.on('before-quit', () => {
  if (downloadedUpdate) {
    void cleanupDownloadedUpdate(downloadedUpdate).catch(error => {
      console.error('Não foi possível remover o pacote temporário da atualização:', error);
    });
  }
});

const hasSingleInstance = app.requestSingleInstanceLock();
if (!hasSingleInstance) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window) {
      if (window.isMinimized()) {
        window.restore();
      }
      window.focus();
    }
  });

  app.whenReady()
    .then(async () => {
      setApplicationMenu(menuLanguage);
      await startPhpServer();
      await createWindow();
    })
    .catch((error) => {
      dialog.showErrorBox(menuTranslations[menuLanguage].menuStartupError, error.message);
      app.quit();
    });

  app.on('activate', () => {
    if (appUrl && BrowserWindow.getAllWindows().length === 0) {
      createWindow().catch((error) => {
        dialog.showErrorBox(menuTranslations[menuLanguage].menuStartupError, error.message);
      });
    }
  });

  app.on('before-quit', stopPhpServer);
  app.on('window-all-closed', () => app.quit());
}
