<#
.SYNOPSIS
  Packages Glass (the home screen) and installs it on your Samsung Smart Monitor.

.DESCRIPTION
  Needs Tizen Studio or the Tizen CLI with the Samsung TV extensions and a
  Samsung certificate profile (see README). The monitor must be in Developer
  Mode with this PC's IP address entered as the Host PC IP.

  The copy that gets installed has the bridge's address and a key for this
  monitor written into js/bridge-config.js, so Glass can show the code for a
  phone and open apps for the remote. On the computer the bridge runs on, get a
  code for that with: node bridge/devices.js pair --screen

.EXAMPLE
  npm run install-monitor -- -MonitorIp 192.168.1.50 -PairCode 123456
.EXAMPLE
  npm run install-monitor -- -MonitorIp 192.168.1.50 -PairCode 123456 -Bridge 192.168.1.20:8800
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File tools\install-on-monitor.ps1 -MonitorIp 192.168.1.50 -PairCode 123456 -CertProfile Glass
#>
param(
  [Parameter(Mandatory = $true)][string]$MonitorIp,
  [string]$CertProfile = "",
  [string]$TizenHome = "",
  [string]$Bridge = "",   # address:port of the bridge, if it isn't this PC
  [string]$PairCode = ""
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

function Fail($msg) {
  Write-Host ""
  Write-Host "  $msg" -ForegroundColor Red
  Write-Host ""
  exit 1
}

if ($MonitorIp -notmatch '^\d{1,3}(\.\d{1,3}){3}$') { Fail "'$MonitorIp' is not an IP address. Find it on the monitor under Settings > General > Network > Network Status > IP Settings." }

# ---- Locate the Tizen tools ----
$homes = @($TizenHome, $env:TIZEN_HOME, 'C:\tizen-studio', "$env:USERPROFILE\tizen-studio", 'C:\tizen-sdk', "$env:USERPROFILE\tizen-sdk") | Where-Object { $_ }
$tizenRoot = $homes | Where-Object { Test-Path (Join-Path $_ 'tools\ide\bin\tizen.bat') } | Select-Object -First 1
if (-not $tizenRoot) { Fail "Tizen Studio / Tizen CLI not found. Install it (see README), or pass -TizenHome <folder>." }
$tizen = Join-Path $tizenRoot 'tools\ide\bin\tizen.bat'
$sdb = Join-Path $tizenRoot 'tools\sdb.exe'
Write-Host "  Tizen tools: $tizenRoot"

# ---- Where the bridge is ----
$prefix = ($MonitorIp -split '\.')[0..2] -join '.'
$pcIp = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -like "$prefix.*" } |
  Select-Object -First 1 -ExpandProperty IPAddress
if (-not $Bridge -and $pcIp) { $Bridge = $pcIp }
if ($Bridge -and $Bridge -notmatch ':\d+$') { $Bridge = "$($Bridge):8800" }
if ($Bridge -and $Bridge -notmatch '^[A-Za-z0-9.-]+:\d+$') { Fail "'$Bridge' is not an address like 192.168.1.20:8800." }
if ($PairCode -and -not $Bridge) { Fail "This PC has no address on $prefix.x. Say where the bridge is with -Bridge." }
if (-not $PairCode) {
  Write-Host "  No -PairCode: Glass will work, but can't show a phone's code or open JioHotstar, Sony LIV and FanCode for the remote." -ForegroundColor Yellow
}

# ---- Build a clean copy (no spaces in names: Tizen installs fail on them) ----
$build = Join-Path $root 'build\Glass'
if (Test-Path $build) { Remove-Item $build -Recurse -Force -Confirm:$false }
New-Item -ItemType Directory -Force $build | Out-Null
Copy-Item (Join-Path $root 'launcher\*') $build -Recurse

# ---- Connect, package, install ----
$serial = "$($MonitorIp):26101"
Write-Host "  Connecting to the monitor ($serial)..."
& $sdb connect $serial
if ($LASTEXITCODE -ne 0) { Fail "Couldn't reach the monitor. Is Developer Mode on, with this PC's IP ($pcIp) set as Host PC IP? Restart the monitor after changing it." }

try {
  # The code works once, so it is used only now that the monitor has answered.
  if ($PairCode) {
    Write-Host "  Pairing with the bridge ($Bridge)..."
    try {
      $body = @{ code = ($PairCode -replace '\s', ''); name = 'Glass' } | ConvertTo-Json
      $paired = Invoke-RestMethod -Method Post -Uri "http://$Bridge/api/pair" -ContentType 'application/json' -Body $body -TimeoutSec 10
    } catch { Fail "The bridge didn't accept the code. Get a new one with: node bridge/devices.js pair --screen" }
    if ($paired.role -ne 'screen') { Fail "That was a phone's code. Get one for the monitor with: node bridge/devices.js pair --screen" }
    $config = "window.GLASS_BRIDGE_URL = 'ws://$Bridge/ws';`nwindow.GLASS_BRIDGE_TOKEN = '$($paired.token)';"
    Set-Content -Encoding UTF8 -Path (Join-Path $build 'js\bridge-config.js') -Value $config
  }

  Write-Host "  Packaging Glass..."
  $pkgArgs = @('package', '-t', 'wgt')
  if ($CertProfile) { $pkgArgs += @('-s', $CertProfile) }
  $pkgArgs += @('--', $build)
  & $tizen @pkgArgs
  if ($LASTEXITCODE -ne 0) { Fail "Packaging failed. Check your Samsung certificate profile in Tizen Studio's Certificate Manager." }

  $wgt = Get-ChildItem $build -Filter '*.wgt' | Select-Object -First 1
  if (-not $wgt) { Fail "No .wgt package was produced." }

  Write-Host "  Installing $($wgt.Name)..."
  & $tizen install -n $wgt.Name -s $serial -- $build
  if ($LASTEXITCODE -ne 0) { Fail "Install failed. Make sure the certificate includes this monitor's DUID and you used 'Permit to install applications' in Device Manager." }
} finally {
  # This copy holds the monitor's key.
  Remove-Item $build -Recurse -Force -Confirm:$false -ErrorAction SilentlyContinue
}

Write-Host ""
Write-Host "  Done. Glass is in your monitor's Apps list." -ForegroundColor Green
Write-Host "  Tip: move it to the first spot in the Apps row, and see README for opening it automatically."
Write-Host ""
