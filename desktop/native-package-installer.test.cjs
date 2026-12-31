const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const test = require('node:test');
const {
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
} = require('./native-package-installer.cjs');

test('detects Arch package ownership for the installed executable', () => {
  const calls = [];
  const packageType = detectInstalledPackageType({
    platform: 'linux',
    env: {},
    executablePaths: ['/usr/bin/extrator-de-videos'],
    run: (command, args) => {
      calls.push([command, args]);
      return { status: command === 'pacman' ? 0 : 1 };
    },
  });

  assert.equal(packageType, 'pacman');
  assert.deepEqual(calls, [[
    'pacman',
    ['-Qo', '--', '/usr/bin/extrator-de-videos'],
  ]]);
});

test('installed package detection prioritizes AppImage and Flatpak markers', () => {
  const run = () => {
    throw new Error('Package ownership must not be queried for these formats.');
  };

  assert.equal(detectInstalledPackageType({
    platform: 'linux',
    env: { APPIMAGE: '/tmp/extrator.AppImage' },
    run,
  }), 'appimage');
  assert.equal(detectInstalledPackageType({
    platform: 'linux',
    env: { FLATPAK_ID: 'io.github.leandrostanger.extrator_de_links_de_video_do_youtube' },
    run,
  }), 'flatpak');
});

test('Pacman install command uses a system auth prompt and keeps the package path as one argument', () => {
  const packagePath = '/tmp/Extrator de Vídeos 1.3.2.pacman';
  assert.deepEqual(getPacmanInstallCommand(packagePath), {
    command: 'pkexec',
    args: ['pacman', '-U', '--noconfirm', packagePath],
  });
  assert.throws(() => getPacmanInstallCommand('/tmp/update.deb'), TypeError);
  assert.throws(() => getPacmanInstallCommand('relative/update.pacman'), TypeError);
});

test('chooses exact release filenames and package-manager commands for desktop targets', () => {
  assert.equal(
    getExpectedReleaseAssetName('deb', '1.3.2', 'arm64'),
    'extrator-de-links-de-video-do-youtube-1.3.2-arm64.deb'
  );
  assert.equal(
    getExpectedReleaseAssetName('rpm', '1.3.2', 'x64'),
    'extrator-de-links-de-video-do-youtube-1.3.2-x86_64.rpm'
  );
  assert.equal(
    getExpectedReleaseAssetName('nsis', '1.3.2', 'arm64'),
    'extrator-de-links-de-video-do-youtube-1.3.2-arm64.exe'
  );
  assert.throws(() => getExpectedReleaseAssetName('deb', '1.3.2', 'x86'), TypeError);

  const packagePath = '/tmp/Extrator de Vídeos 1.3.2.deb';
  assert.deepEqual(getLinuxInstallCommand('deb', packagePath), {
    command: 'pkexec',
    args: ['apt-get', 'install', '-y', '--', packagePath],
  });
  assert.deepEqual(getLinuxInstallCommand('rpm', '/tmp/update.rpm', {
    run: command => ({ status: command === 'dnf' ? 0 : 1 }),
  }), {
    command: 'pkexec',
    args: ['dnf', 'install', '-y', '--', '/tmp/update.rpm'],
  });
  assert.deepEqual(getLinuxInstallCommand('rpm', '/tmp/update.rpm', {
    run: command => ({ status: command === 'zypper' ? 0 : 1 }),
  }), {
    command: 'pkexec',
    args: ['zypper', '--non-interactive', 'install', '/tmp/update.rpm'],
  });
  assert.deepEqual(getLinuxInstallCommand('rpm', '/tmp/update.rpm', {
    run: command => ({ status: command === 'yum' ? 0 : 1 }),
  }), {
    command: 'pkexec',
    args: ['yum', 'install', '-y', '/tmp/update.rpm'],
  });
  assert.throws(() => getLinuxInstallCommand('deb', 'relative/update.deb'), TypeError);
});

test('Flatpak update preserves the existing user or system installation scope', () => {
  const userHome = '/home/test-user';
  assert.equal(getFlatpakInstallScope('io.example.App', {
    homeDirectory: userHome,
    run: () => ({
      status: 0,
      stdout: `${userHome}/.local/share/flatpak/app/io.example.App/x86_64/stable/active`,
    }),
  }), 'user');
  assert.equal(getFlatpakInstallScope('io.example.App', {
    homeDirectory: userHome,
    run: () => ({
      status: 0,
      stdout: '/var/lib/flatpak/app/io.example.App/x86_64/stable/active',
    }),
  }), 'system');
  assert.deepEqual(getLinuxInstallCommand('flatpak', '/tmp/update.flatpak', {
    env: { FLATPAK_ID: 'io.example.App' },
    homeDirectory: userHome,
    run: (command, args) => {
      assert.equal(command, 'flatpak-spawn');
      assert.deepEqual(args.slice(0, 2), ['--host', 'flatpak']);
      return {
        status: 0,
        stdout: `${userHome}/.local/share/flatpak/app/io.example.App/x86_64/stable/active`,
      };
    },
  }), {
    command: 'flatpak-spawn',
    args: [
      '--host',
      'flatpak',
      'install',
      '--user',
      '--or-update',
      '--noninteractive',
      '--bundle',
      '/tmp/update.flatpak',
    ],
  });
  assert.deepEqual(getLinuxInstallCommand('flatpak', '/tmp/update.flatpak', {
    env: { FLATPAK_ID: 'io.example.App' },
    homeDirectory: userHome,
    run: () => ({
      status: 0,
      stdout: '/var/lib/flatpak/app/io.example.App/x86_64/stable/active',
    }),
  }), {
    command: 'flatpak-spawn',
    args: [
      '--host',
      'pkexec',
      'flatpak',
      'install',
      '--system',
      '--or-update',
      '--noninteractive',
      '--bundle',
      '/tmp/update.flatpak',
    ],
  });
  assert.throws(() => getFlatpakInstallScope('../invalid'), TypeError);
});

test('downloads the release package, installs it through pkexec, and removes the temporary file', async () => {
  const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'extrator-updater-test-'));
  const packageBytes = Buffer.from('mock pacman package');
  const asset = {
    name: 'extrator-de-links-de-video-do-youtube-1.3.2-x64.pacman',
    downloadUrl: 'https://github.com/LeandroStanger/Extrator-de-Links-de-Video-do-YouTube/releases/download/v1.3.2/extrator-de-links-de-video-do-youtube-1.3.2-x64.pacman',
    format: 'Pacman',
    type: 'pacman',
  };
  let command;
  let args;
  let downloaded;
  const progressUpdates = [];

  try {
    downloaded = await downloadPacmanUpdate(asset, '1.3.2', {
      architecture: 'x64',
      tempDirectory,
      onProgress: progress => progressUpdates.push(progress),
      fetchImpl: async () => {
        const response = new Response(packageBytes, {
          headers: { 'content-length': String(packageBytes.length) },
        });
        Object.defineProperty(response, 'url', {
          value: 'https://objects.githubusercontent.com/release-assets/package',
        });
        return response;
      },
    });

    assert.deepEqual(fsSync.readFileSync(downloaded.assetPath), packageBytes);
    assert.equal(progressUpdates.at(-1).percent, 100);
    await installPacmanUpdate(downloaded, {
      architecture: 'x64',
      spawnProcess: (receivedCommand, receivedArgs) => {
        command = receivedCommand;
        args = receivedArgs;
        assert.deepEqual(fsSync.readFileSync(args.at(-1)), packageBytes);
        const child = new EventEmitter();
        child.stderr = new PassThrough();
        queueMicrotask(() => child.emit('close', 0, null));
        return child;
      },
    });

    assert.equal(command, 'pkexec');
    assert.equal(args[0], 'pacman');
    assert.equal(args[1], '-U');
    assert.equal(args[2], '--noconfirm');
    assert.equal(path.extname(args[3]), '.pacman');
  } finally {
    if (downloaded) await cleanupDownloadedUpdate(downloaded);
    assert.deepEqual(await fs.readdir(tempDirectory), []);
    await fs.rm(tempDirectory, { recursive: true, force: true });
  }
});

test('downloads and installs the matching DEB using the system authorization prompt', async () => {
  const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'extrator-deb-test-'));
  const packageBytes = Buffer.from('mock deb package');
  const asset = {
    name: 'extrator-de-links-de-video-do-youtube-1.3.2-amd64.deb',
    downloadUrl: 'https://github.com/LeandroStanger/Extrator-de-Links-de-Video-do-YouTube/releases/download/v1.3.2/extrator-de-links-de-video-do-youtube-1.3.2-amd64.deb',
    format: 'DEB/APT',
    type: 'deb',
  };
  let downloaded;
  let command;
  let args;

  try {
    downloaded = await downloadPackageUpdate(asset, '1.3.2', 'deb', {
      architecture: 'x64',
      tempDirectory,
      fetchImpl: async () => {
        const response = new Response(packageBytes);
        Object.defineProperty(response, 'url', {
          value: 'https://objects.githubusercontent.com/release-assets/deb',
        });
        return response;
      },
    });
    await installLinuxPackageUpdate(downloaded, 'deb', {
      architecture: 'x64',
      spawnProcess: (receivedCommand, receivedArgs) => {
        command = receivedCommand;
        args = receivedArgs;
        assert.deepEqual(fsSync.readFileSync(args.at(-1)), packageBytes);
        const child = new EventEmitter();
        child.stderr = new PassThrough();
        queueMicrotask(() => child.emit('close', 0, null));
        return child;
      },
    });

    assert.equal(command, 'pkexec');
    assert.deepEqual(args.slice(0, 4), ['apt-get', 'install', '-y', '--']);
    assert.equal(path.extname(args.at(-1)), '.deb');
  } finally {
    if (downloaded) await cleanupDownloadedUpdate(downloaded);
    assert.deepEqual(await fs.readdir(tempDirectory), []);
    await fs.rm(tempDirectory, { recursive: true, force: true });
  }
});

test('rejects a package with a wrong architecture before downloading it', async () => {
  let downloaded = false;
  await assert.rejects(downloadPacmanUpdate({
    name: 'extrator-de-links-de-video-do-youtube-1.3.2-aarch64.pacman',
    downloadUrl: 'https://github.com/LeandroStanger/Extrator-de-Links-de-Video-do-YouTube/releases/download/v1.3.2/package.pacman',
    format: 'Pacman',
    type: 'pacman',
  }, '1.3.2', {
    architecture: 'x64',
    tempDirectory: os.tmpdir(),
    fetchImpl: async () => {
      downloaded = true;
      throw new Error('Should not download an incompatible package.');
    },
  }), TypeError);
  assert.equal(downloaded, false);
});

test('downloads only the matching AppImage and atomically replaces the installed file', async () => {
  const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'extrator-appimage-test-'));
  const appImagePath = path.join(tempDirectory, 'extrator.AppImage');
  const appImageBytes = Buffer.alloc(20);
  Buffer.from([0x7f, 0x45, 0x4c, 0x46]).copy(appImageBytes);
  appImageBytes[4] = 2;
  appImageBytes[5] = 1;
  appImageBytes.writeUInt16LE(0x003e, 18);
  const asset = {
    name: 'extrator-de-links-de-video-do-youtube-1.3.2-x86_64.AppImage',
    downloadUrl: 'https://github.com/LeandroStanger/Extrator-de-Links-de-Video-do-YouTube/releases/download/v1.3.2/extrator-de-links-de-video-do-youtube-1.3.2-x86_64.AppImage',
    format: 'AppImage',
    type: 'appimage',
  };
  let downloaded;

  try {
    await fs.writeFile(appImagePath, 'old AppImage');
    await fs.chmod(appImagePath, 0o755);
    downloaded = await downloadAppImageUpdate(asset, '1.3.2', {
      architecture: 'x64',
      tempDirectory,
      fetchImpl: async () => {
        const response = new Response(appImageBytes, {
          headers: { 'content-length': String(appImageBytes.length) },
        });
        Object.defineProperty(response, 'url', {
          value: 'https://objects.githubusercontent.com/release-assets/appimage',
        });
        return response;
      },
    });
    await installAppImageUpdate(downloaded, { architecture: 'x64', appImagePath });

    assert.deepEqual(await fs.readFile(appImagePath), appImageBytes);
    assert.equal((await fs.stat(appImagePath)).mode & 0o777, 0o755);
  } finally {
    if (downloaded) await cleanupDownloadedUpdate(downloaded);
    assert.deepEqual((await fs.readdir(tempDirectory)).sort(), ['extrator.AppImage']);
    await fs.rm(tempDirectory, { recursive: true, force: true });
  }
});

test('does not replace the installed AppImage with an asset for another architecture', async () => {
  const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'extrator-appimage-arch-test-'));
  const appImagePath = path.join(tempDirectory, 'extrator.AppImage');
  const appImageBytes = Buffer.alloc(20);
  Buffer.from([0x7f, 0x45, 0x4c, 0x46]).copy(appImageBytes);
  appImageBytes[4] = 2;
  appImageBytes[5] = 1;
  appImageBytes.writeUInt16LE(0x00b7, 18);
  const asset = {
    name: 'extrator-de-links-de-video-do-youtube-1.3.2-x86_64.AppImage',
    downloadUrl: 'https://github.com/LeandroStanger/Extrator-de-Links-de-Video-do-YouTube/releases/download/v1.3.2/extrator-de-links-de-video-do-youtube-1.3.2-x86_64.AppImage',
    format: 'AppImage',
    type: 'appimage',
  };
  let downloaded;

  try {
    await fs.writeFile(appImagePath, 'installed AppImage');
    downloaded = await downloadAppImageUpdate(asset, '1.3.2', {
      architecture: 'x64',
      tempDirectory,
      fetchImpl: async () => {
        const response = new Response(appImageBytes);
        Object.defineProperty(response, 'url', {
          value: 'https://objects.githubusercontent.com/release-assets/appimage',
        });

        return response;
      },
    });
    await assert.rejects(installAppImageUpdate(downloaded, {
      architecture: 'x64',
      appImagePath,
    }), /não corresponde à arquitetura instalada/);

    assert.equal(await fs.readFile(appImagePath, 'utf8'), 'installed AppImage');
  } finally {
    if (downloaded) await cleanupDownloadedUpdate(downloaded);
    assert.deepEqual((await fs.readdir(tempDirectory)).sort(), ['extrator.AppImage']);
    await fs.rm(tempDirectory, { recursive: true, force: true });
  }
});

test('launches the Windows installer helper with the validated app and version state', async () => {
  const tempDirectory = path.join(os.tmpdir(), 'extrator-update-test-windows');
  const helperDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'extrator-helper-test-'));
  const helperScriptPath = path.join(helperDirectory, 'windows-update-helper.ps1');
  await fs.writeFile(helperScriptPath, '');
  const assetName = getExpectedReleaseAssetName('nsis', '1.3.2', 'x64');
  const downloaded = {
    type: 'nsis',
    version: '1.3.2',
    architecture: 'x64',
    temporaryDirectory: tempDirectory,
    assetPath: path.join(tempDirectory, assetName),
    asset: { name: assetName },
  };
  let command;
  let args;
  let options;
  let detachedChild;
  let detached = false;

  try {
    await startWindowsUpdate(downloaded, {
      architecture: 'x64',
      applicationPath: '/opt/extrator-de-videos',
      helperScriptPath,
      platform: 'win32',
      spawnProcess: (receivedCommand, receivedArgs, receivedOptions) => {
        command = receivedCommand;
        args = receivedArgs;
        options = receivedOptions;
        detachedChild = new EventEmitter();
        detachedChild.unref = () => {
          detached = true;
        };
        queueMicrotask(() => detachedChild.emit('spawn'));
        return detachedChild;
      },
    });

    assert.equal(command, 'powershell.exe');
    assert.equal(args[args.indexOf('-InstallerPath') + 1], downloaded.assetPath);
    assert.equal(args[args.indexOf('-ApplicationPath') + 1], '/opt/extrator-de-videos');
    assert.equal(args[args.indexOf('-ExpectedVersion') + 1], '1.3.2');
    assert.equal(options.detached, true);
    assert.equal(options.windowsHide, true);
    assert.equal(detached, true);
  } finally {
    await fs.rm(helperDirectory, { recursive: true, force: true });
  }
});
