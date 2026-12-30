import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = path.join(
  root,
  'public',
  'extrator-de-links-de-video-do-youtube.webp'
);
const outputPath = path.join(root, 'build', 'generated-icons', 'app-icon.png');
const source = sharp(sourcePath);
const metadata = await source.metadata();

if (metadata.format !== 'webp') {
  throw new TypeError(`O ícone-fonte precisa ser WebP; recebido: ${metadata.format || 'desconhecido'}.`);
}

await fs.mkdir(path.dirname(outputPath), { recursive: true });
await source.resize(512, 512, { fit: 'contain' }).png().toFile(outputPath);
console.log(`Ícone nativo gerado em ${path.relative(root, outputPath)}.`);
