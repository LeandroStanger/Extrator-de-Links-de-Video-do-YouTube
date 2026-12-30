import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [target, requestedArchitecture = 'both'] = process.argv.slice(2);
const supportedTargets = new Set(['linux', 'windows', 'flatpak', 'mac']);
const supportedArchitectures = new Set(['x64', 'arm64', 'both']);

if (!supportedTargets.has(target) || !supportedArchitectures.has(requestedArchitecture)) {
  console.error('Uso: node scripts/build-desktop.mjs <linux|windows|flatpak|mac> <x64|arm64|both>');
  process.exit(2);
}

if (target === 'mac' && process.platform !== 'darwin') {
  console.error('A geração do instalador macOS precisa ser executada em um runner Mac.');
  process.exit(1);
}

const architectures = requestedArchitecture === 'both'
  ? ['x64', 'arm64']
  : [requestedArchitecture];
const electronBuilder = process.env.ELECTRON_BUILDER_CLI
  || path.join(root, 'node_modules', 'electron-builder', 'cli.js');
if (!fs.existsSync(electronBuilder)) {
  console.error('Dependências ausentes. Execute npm ci antes de gerar os instaladores.');
  process.exit(1);
}

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

run(process.execPath, [path.join(root, 'scripts', 'prepare-icons.mjs')]);

for (const architecture of architectures) {
  const runtimePlatform = target === 'windows'
    ? 'windows'
    : target === 'mac'
      ? 'macos'
      : 'linux';
  run('bash', [
    path.join(root, 'scripts', 'prepare-runtimes.sh'),
    runtimePlatform,
    architecture,
  ]);

  const archFlag = `--${architecture}`;
  if (target === 'linux') {
    run(process.execPath, [
      electronBuilder,
      '--linux',
      'AppImage',
      'deb',
      'rpm',
      'pacman',
      archFlag,
    ]);
  } else if (target === 'windows') {
    run(process.execPath, [
      electronBuilder,
      '--win',
      'nsis',
      archFlag,
    ]);
  } else if (target === 'mac') {
    run(process.execPath, [
      electronBuilder,
      '--mac',
      'dmg',
      'zip',
      archFlag,
    ]);
  } else {
    const stagingDirectory = path.join(root, 'dist', 'flatpak', `staging-${architecture}`);
    run(process.execPath, [
      electronBuilder,
      '--linux',
      'dir',
      archFlag,
      `--config.directories.output=${stagingDirectory}`,
    ]);
    run(process.execPath, [
      path.join(root, 'scripts', 'build-flatpak.mjs'),
      architecture,
      stagingDirectory,
    ]);
  }
}
