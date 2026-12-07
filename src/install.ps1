# SPDX-License-Identifier: Apache-2.0
# Scraptron worker installer for Windows (PowerShell 5.1 or 7). Served by Scraptron at /install.ps1.
# Needs $env:SCRAPTRON_SERVER and $env:SCRAPTRON_WORKER_TOKEN (shown once in Scraptron -> Workers -> Add a machine).
#   $env:SCRAPTRON_SERVICE = '1'   start at sign-in (in the background) instead of running in this window
#   $env:SCRAPTRON_NO_START = '1'  install only
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Fail($msg) { Write-Host $msg -ForegroundColor Red; throw $msg }

$Server = $env:SCRAPTRON_SERVER
$Token = $env:SCRAPTRON_WORKER_TOKEN
if (-not $Server) { Fail 'Set SCRAPTRON_SERVER (copy the full line from Scraptron).' }
if (-not $Token) { Fail 'Set SCRAPTRON_WORKER_TOKEN (copy the full line from Scraptron).' }
$Server = $Server.TrimEnd('/')

$Dir = if ($env:SCRAPTRON_HOME) { $env:SCRAPTRON_HOME } else { Join-Path $HOME '.scraptron' }
$Bin = Join-Path $Dir 'bin'
$Exe = Join-Path $Bin 'scraptron.exe'
$Launcher = Join-Path $Dir 'start-worker.ps1'
$RunKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'

# x64 PowerShell on an ARM PC says AMD64 here and ARM64 in PROCESSOR_ARCHITEW6432.
$cpu = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
$arch = switch ($cpu) { 'AMD64' { 'x86_64' } 'ARM64' { 'aarch64' } default { Fail "This PC's processor ($cpu) isn't supported." } }
$Platform = "Windows-$arch"

New-Item -ItemType Directory -Force -Path $Bin | Out-Null
# Only you (and the system) may open the folder: the token in it lets this PC act as a worker.
$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
& icacls $Dir /inheritance:r /grant:r "${me}:(OI)(CI)F" /grant:r 'SYSTEM:(OI)(CI)F' | Out-Null

# A worker already running from this folder (an earlier install) holds scraptron.exe open.
Get-Process scraptron -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $Exe } | Stop-Process -Force -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name like 'powershell%' or Name = 'pwsh.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($Launcher) -and $_.ProcessId -ne $PID } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 500

Write-Host "Downloading scraptron from $Server ..."
$tmp = "$Exe.tmp"
function Get-Build($platform) {
    # The token goes in a header, never on a command line or in the address.
    Invoke-WebRequest -UseBasicParsing -Uri "$Server/download/scraptron?platform=$platform" -Headers @{ Authorization = "Bearer $Token" } -OutFile $tmp
}
try {
    Get-Build $Platform
} catch {
    try {
        # Windows on ARM runs x64 programs too.
        if ($arch -ne 'aarch64') { throw }
        Get-Build 'Windows-x86_64'
    } catch {
        Remove-Item -Force $tmp -ErrorAction SilentlyContinue
        Fail "Could not download scraptron for $Platform from $Server (wrong token, or the server has no build for $Platform yet)."
    }
}
Move-Item -Force $tmp $Exe
Remove-Item -Force "$Exe.old" -ErrorAction SilentlyContinue

# Settings, in the folder only you can open.
@(
    "SCRAPTRON_SERVER=$Server"
    "SCRAPTRON_WORKER_TOKEN=$Token"
    "SCRAPTRON_WORKSPACES=$(Join-Path $Dir 'workspaces')"
) | Set-Content -Encoding ASCII -Path (Join-Path $Dir 'worker.env')

# Starts the worker with its settings, and again after an update (exit code 75) or a crash. Ctrl-C ends it.
@'
$ErrorActionPreference = 'Stop'
$Dir = Split-Path -Parent $MyInvocation.MyCommand.Path
Get-Content (Join-Path $Dir 'worker.env') | ForEach-Object {
    $k, $v = $_ -split '=', 2
    if ($k) { [Environment]::SetEnvironmentVariable($k, $v, 'Process') }
}
$env:SCRAPTRON_LAUNCHER = '1'
$exe = Join-Path $Dir 'bin\scraptron.exe'
$log = Join-Path $Dir 'worker.log'
while ($true) {
    if ($args -contains '-Background') { & $exe worker *>> $log } else { & $exe worker }
    $code = $LASTEXITCODE
    if ($code -eq 0) { break }
    if ($code -ne 75) { Start-Sleep -Seconds 5 }
}
'@ | Set-Content -Encoding UTF8 -Path $Launcher

# What agents need on this PC, and how to install what's missing (the worker notices it within a minute).
$how = @{
    claude = 'irm https://claude.ai/install.ps1 | iex   (then run claude once to sign in)'
    codex  = 'npm install -g @openai/codex   (needs Node.js; then run codex login)'
    git    = 'winget install --id Git.Git -e'
}
$missing = $false
foreach ($t in 'claude', 'codex', 'git') {
    $found = (Get-Command $t -ErrorAction SilentlyContinue) -or (Test-Path (Join-Path $HOME ".local\bin\$t.exe"))
    if ($found) { Write-Host "  found $t" } else { $missing = $true; Write-Host "  missing ${t}: install with  $($how[$t])" -ForegroundColor Yellow }
}
if ($missing) { Write-Host '  Agents need git and Claude Code or Codex (or Gemini CLI: npm install -g @google/gemini-cli). The worker notices new tools within a minute.' }
if (-not (Test-Path (Join-Path $HOME '.local\bin\claude.exe')) -and (Get-Command claude.cmd -ErrorAction SilentlyContinue)) {
    Write-Host '  Claude Code from npm can''t take an agent''s instructions on Windows; install it with: irm https://claude.ai/install.ps1 | iex'
}

$run = "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Launcher`" -Background"
if ($env:SCRAPTRON_SERVICE -eq '1') {
    Set-ItemProperty -Path $RunKey -Name 'Scraptron worker' -Value $run
    Start-Process powershell.exe -WindowStyle Hidden -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$Launcher`"", '-Background'
    Write-Host "Installed. The worker starts at sign-in (log: $(Join-Path $Dir 'worker.log'))."
    return
}
# A plain install replaces a start at sign-in from before.
Remove-ItemProperty -Path $RunKey -Name 'Scraptron worker' -ErrorAction SilentlyContinue

if ($env:SCRAPTRON_NO_START -eq '1') {
    Write-Host "Installed. Start it with: powershell -ExecutionPolicy Bypass -File `"$Launcher`""
    return
}

Write-Host 'Starting the worker (Ctrl-C to stop) ...'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $Launcher
