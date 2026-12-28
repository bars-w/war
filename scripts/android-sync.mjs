#!/usr/bin/env node
// Cross-platform Android sync entry: builds dist/android, then invokes the local
// official Capacitor CLI (`cap sync android`) in-process via Node's child_process
// with no shell, so no Unix `VAR=value command` or `&&` syntax is required.
//
//   npm run android:sync
//
// This copies the built web app and Capacitor plugin sources into android/.
// It does not compile an APK and does not need Android SDK/Gradle.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAndroidArtifact } from './build-android.mjs';

const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));

function fail(message) {
  console.error(`[android:sync] ${message}`);
  process.exit(1);
}

async function runCapacitorSync() {
  const cliPath = resolve(projectRoot, 'node_modules/@capacitor/cli/bin/capacitor');
  if (!existsSync(cliPath)) {
    throw new Error('@capacitor/cli is not installed; run npm install first');
  }
  await new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [cliPath, 'sync', 'android'], {
      cwd: projectRoot,
      env: process.env,
      stdio: 'inherit',
      shell: false,
    });
    child.once('error', (error) =>
      reject(new Error(`failed to start Capacitor CLI: ${error.message}`, { cause: error })),
    );
    child.once('exit', (code, signal) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`cap sync android exited with ${code ?? `signal ${signal ?? 'unknown'}`}`));
    });
  });
}

const args = process.argv.slice(2);
if (args.length > 0) {
  fail(`Unknown argument(s): ${args.join(' ')}. npm run android:sync does not accept arguments.`);
}
if (process.env.GAMEKIT_OUT_DIR) {
  fail(
    'GAMEKIT_OUT_DIR is not supported by android:sync because capacitor.config.ts copies dist/android. Use npm run build:android for custom QA output directories.',
  );
}

try {
  await buildAndroidArtifact();
  await runCapacitorSync();
  console.log('[android:sync] Built dist/android and ran official cap sync android.');
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
