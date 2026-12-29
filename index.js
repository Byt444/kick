/**
 * MANSOURKO CONTROL — Enzonic / Pterodactyl Production Entrypoint
 *
 * Set your Enzonic / Pterodactyl "Main File" / "Startup File" to: index.js
 * Startup command: node index.js
 *
 * Automatically:
 *  1. Defaults NODE_ENV=production
 *  2. Reads Enzonic/Pterodactyl SERVER_PORT when PORT is not explicitly set
 *  3. Builds frontend + server bundles once if dist/ is not already uploaded
 *  4. Launches the compiled Node.js server (dist/server.mjs)
 */
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath, pathToFileURL } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = 'production';
}

if (!process.env.PORT && process.env.SERVER_PORT) {
  process.env.PORT = process.env.SERVER_PORT;
}

const distServerPath = path.resolve(__dirname, 'dist', 'server.mjs');
const distIndexPath = path.resolve(__dirname, 'dist', 'index.html');
const viteBin = path.resolve(__dirname, 'node_modules', '.bin', 'vite');
const esbuildBin = path.resolve(__dirname, 'node_modules', '.bin', 'esbuild');

if (!fs.existsSync(distServerPath) || !fs.existsSync(distIndexPath)) {
  if (!fs.existsSync(viteBin) || !fs.existsSync(esbuildBin)) {
    console.log('[MANSOURKO CONTROL] Build tools missing — running npm install...');
    execSync('npm install --no-audit --no-fund', {
      cwd: __dirname,
      stdio: 'inherit',
      env: { ...process.env, NODE_ENV: 'development' },
    });
  }
  console.log('[MANSOURKO CONTROL] Production build not found — building frontend and server bundles...');
  execSync('npm run build:all', {
    cwd: __dirname,
    stdio: 'inherit',
    env: { ...process.env },
  });
}

console.log(
  `[MANSOURKO CONTROL] Booting production server (NODE_ENV=${process.env.NODE_ENV}, PORT=${process.env.PORT || 3000})...`
);

await import(pathToFileURL(distServerPath).href);
