<#
.SYNOPSIS
  Starts the Glass Remote bridge automatically (hidden) when you sign in to Windows.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File tools\autostart.ps1            # turn on
  powershell -ExecutionPolicy Bypass -File tools\autostart.ps1 -Disable   # turn off
#>
param([switch]$Disable)

$ErrorActionPreference = 'Stop'
$startup = [Environment]::GetFolderPath('Startup')
$launcher = Join-Path $startup 'GlassRemoteBridge.vbs'

if ($Disable) {
  if (Test-Path $launcher) { Remove-Item $launcher -Confirm:$false }
  Write-Host "  Autostart turned off."
  exit 0
}

$root = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node -ErrorAction Stop).Source
$log = Join-Path $root 'bridge\data\bridge.log'
New-Item -ItemType Directory -Force (Split-Path $log) | Out-Null

$cmd = "cmd /c cd /d `"$root`" && `"$node`" bridge\server.js >> `"$log`" 2>&1"
$vbs = 'CreateObject("WScript.Shell").Run "' + $cmd.Replace('"', '""') + '", 0, False'
Set-Content -Encoding ASCII -Path $launcher -Value $vbs

Write-Host "  Autostart turned on: the bridge will start hidden when you sign in."
Write-Host "  Log file: $log"
Write-Host "  Start it now without signing out: wscript `"$launcher`""
