import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const csFile = path.join(__dirname, 'native', 'LcuBridge.cs');
const distDir = path.join(__dirname, 'dist');
const outputExe = path.join(distDir, 'lcu-bridge.exe');
const cscPath = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';

if (process.platform !== 'win32') {
  throw new Error('Native csc.exe build is supported on Windows only.');
}
if (!fs.existsSync(cscPath)) {
  throw new Error(`Windows .NET C# compiler not found at: ${cscPath}`);
}

fs.mkdirSync(distDir, { recursive: true });

console.log('[1/1] Compiling ultra-lightweight native Windows exe via csc.exe...');
execFileSync(
  cscPath,
  [
    '/nologo',
    '/target:exe',
    '/optimize+',
    '/platform:anycpu',
    '/reference:System.Web.Extensions.dll',
    '/reference:System.Management.dll',
    `/out:${outputExe}`,
    csFile,
  ],
  { cwd: __dirname, stdio: 'inherit' },
);

const stat = fs.statSync(outputExe);
console.log(`\nDone! Built ${outputExe} (${(stat.size / 1024).toFixed(1)} KB)`);
