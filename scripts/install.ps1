# SPDX-License-Identifier: Apache-2.0
# Scraptron in one step, for Windows (PowerShell):
#   irm https://github.com/bitcko/Scraptron/releases/latest/download/install.ps1 | iex
# Downloads scraptron.exe (the server, the web app and this machine's worker), installs Postgres with
# winget when the machine has none, and starts it. Then open http://localhost:4780 and create your account.
#   $env:SCRAPTRON_VERSION   a release other than the latest;  $env:SCRAPTRON_DOWNLOAD  where releases are
#   $env:SCRAPTRON_NO_START  '1' installs only;               $env:DATABASE_URL       your own Postgres
$ErrorActionPreference = 'Stop'
$dir = if ($env:SCRAPTRON_HOME) { $env:SCRAPTRON_HOME } else { Join-Path $HOME '.scraptron' }
$arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'aarch64' } else { 'x86_64' }
$platform = "Windows-$arch"
$base = if ($env:SCRAPTRON_DOWNLOAD) { $env:SCRAPTRON_DOWNLOAD } else { 'https://github.com/bitcko/Scraptron/releases' }
$url = if ($env:SCRAPTRON_VERSION) { "$base/download/$($env:SCRAPTRON_VERSION)/scraptron-$platform.exe" } else { "$base/latest/download/scraptron-$platform.exe" }
$bin = Join-Path $dir 'bin'
New-Item -ItemType Directory -Force -Path $bin | Out-Null
$exe = Join-Path $bin 'scraptron.exe'
Write-Host "Downloading Scraptron for $platform ..."
Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile "$exe.tmp"
Move-Item -Force "$exe.tmp" $exe
Write-Host "Installed $exe"

function Test-Postgres {
  if (Get-Command initdb -ErrorAction SilentlyContinue) { return $true }
  return [bool](Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\initdb.exe' -ErrorAction SilentlyContinue)
}
if (-not $env:DATABASE_URL -and -not (Test-Postgres)) {
  Write-Host 'Installing Postgres (Scraptron keeps its data there) ...'
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    winget install --silent --accept-package-agreements --accept-source-agreements PostgreSQL.PostgreSQL.17
  } else {
    throw 'Install Postgres 17 from https://www.postgresql.org/download/windows/, then run this again.'
  }
}
if ($env:SCRAPTRON_NO_START -eq '1') { Write-Host "Start it with: $exe serve   then open http://localhost:4780"; return }
Write-Host 'Starting Scraptron: open http://localhost:4780 and create your account (Ctrl+C stops it).'
& $exe serve
