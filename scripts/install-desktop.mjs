import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const icon = path.join(root, 'assets', 'iskele.ico');
const vbs = path.join(root, 'Iskele.vbs');

function desktopDir() {
  const candidates = [
    process.env.OneDrive ? path.join(process.env.OneDrive, 'Desktop') : '',
    path.join(os.homedir(), 'OneDrive', 'Desktop'),
    path.join(os.homedir(), 'Desktop'),
  ].filter(Boolean);
  return candidates.find((dir) => fs.existsSync(dir)) || path.join(os.homedir(), 'Desktop');
}

function psQuote(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

const desktop = desktopDir();
const shortcut = path.join(desktop, 'İskele.lnk');
fs.mkdirSync(path.dirname(icon), { recursive: true });
fs.mkdirSync(desktop, { recursive: true });

const script = `
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap 64, 64
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.Clear([System.Drawing.Color]::FromArgb(255, 14, 15, 18))
$brush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 224, 177, 90))
$pen = New-Object System.Drawing.Pen $brush, 4
$pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
$pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
$g.DrawLine($pen, 10, 50, 54, 50)
$g.DrawLine($pen, 16, 50, 16, 26)
$g.DrawLine($pen, 26, 50, 26, 26)
$g.DrawLine($pen, 38, 50, 38, 14)
$g.DrawLine($pen, 48, 50, 48, 14)
$hicon = $bmp.GetHicon()
$icon = [System.Drawing.Icon]::FromHandle($hicon)
$stream = [System.IO.File]::Create(${psQuote(icon)})
$icon.Save($stream)
$stream.Close()
$g.Dispose()
$bmp.Dispose()
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut(${psQuote(shortcut)})
$link.TargetPath = 'wscript.exe'
$link.Arguments = ${psQuote(`//B "${vbs}"`)}
$link.WorkingDirectory = ${psQuote(root)}
$link.WindowStyle = 7
$link.IconLocation = ${psQuote(`${icon},0`)}
$link.Description = 'İskele'
$link.Save()
`;

const made = spawnSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' });
if (made.status !== 0 || !fs.existsSync(shortcut) || !fs.existsSync(icon)) {
  console.error(made.stderr || made.stdout || 'Masaüstü kısayolu yazılamadı');
  process.exit(1);
}
console.log(shortcut);
