import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageVersion = JSON.parse(
  fs.readFileSync(path.join(root, 'package.json'), 'utf8')
).version;
const [architecture, stagingArgument] = process.argv.slice(2);
const flatpakArchitecture = architecture === 'x64'
  ? 'x86_64'
  : architecture === 'arm64'
    ? 'aarch64'
    : null;

if (!flatpakArchitecture || !stagingArgument) {
  console.error('Uso: node scripts/build-flatpak.mjs <x64|arm64> <diretório-de-staging>');
  process.exit(2);
}

const stagingDirectory = path.resolve(root, stagingArgument);
const appDirectory = [
  path.join(stagingDirectory, 'linux-unpacked'),
  path.join(stagingDirectory, 'linux-arm64-unpacked'),
].find((candidate) => fs.existsSync(path.join(candidate, 'extrator-de-videos')));
if (!appDirectory) {
  console.error(`App Electron não encontrado na saída de ${stagingDirectory}.`);
  process.exit(1);
}

const flatpakRoot = path.join(root, 'build', 'flatpak');
const sourceDirectory = path.join(flatpakRoot, `source-${architecture}`);
const buildDirectory = path.join(flatpakRoot, `build-${architecture}`);
const repositoryDirectory = path.join(root, 'dist', 'flatpak', `repo-${architecture}`);
const manifestPath = path.join(flatpakRoot, `manifest-${architecture}.json`);
const artifactPath = path.join(
  root,
  'dist',
  `extrator-de-links-de-video-do-youtube-${packageVersion}-${flatpakArchitecture}.flatpak`
);

fs.rmSync(sourceDirectory, { recursive: true, force: true });
fs.mkdirSync(sourceDirectory, { recursive: true });
fs.cpSync(appDirectory, sourceDirectory, { recursive: true });
fs.copyFileSync(
  path.join(root, 'extrator-de-videos.desktop'),
  path.join(sourceDirectory, 'extrator-de-videos.desktop')
);
const manifest = {
  'app-id': 'io.github.leandrostanger.extrator_de_links_de_video_do_youtube',
  branch: 'stable',
  runtime: 'org.freedesktop.Platform',
  'runtime-version': '26.08',
  sdk: 'org.freedesktop.Sdk',
  command: 'extrator-de-videos',
  'finish-args': [
    '--share=network',
    '--share=ipc',
    '--filesystem=/tmp',
    '--talk-name=org.freedesktop.Flatpak',
    '--socket=x11',
    '--socket=wayland',
    '--socket=fallback-x11',
    '--device=dri',
  ],
  modules: [{
    name: 'extrator-de-videos',
    buildsystem: 'simple',
    'build-commands': [
      'install -d /app/opt/extrator-de-videos',
      'cp -a . /app/opt/extrator-de-videos/',
      'install -d /app/bin',
      'ln -s /app/opt/extrator-de-videos/extrator-de-videos /app/bin/extrator-de-videos',
      'install -Dm644 /app/opt/extrator-de-videos/extrator-de-videos.desktop /app/share/applications/io.github.leandrostanger.extrator_de_links_de_video_do_youtube.desktop',
      'install -Dm644 /app/opt/extrator-de-videos/resources/app-icon.png /app/share/icons/hicolor/512x512/apps/io.github.leandrostanger.extrator_de_links_de_video_do_youtube.png',
    ],
    sources: [{
      type: 'dir',
      path: sourceDirectory,
    }],
  }],
};
fs.mkdirSync(flatpakRoot, { recursive: true });
fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
fs.mkdirSync(path.dirname(artifactPath), { recursive: true });

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

run('flatpak-builder', [
  '--force-clean',
  `--arch=${flatpakArchitecture}`,
  `--repo=${repositoryDirectory}`,
  buildDirectory,
  manifestPath,
]);
run('flatpak', [
  'build-bundle',
  `--arch=${flatpakArchitecture}`,
  '--runtime-repo=https://dl.flathub.org/repo/flathub.flatpakrepo',
  repositoryDirectory,
  artifactPath,
  'io.github.leandrostanger.extrator_de_links_de_video_do_youtube',
  'stable',
]);
