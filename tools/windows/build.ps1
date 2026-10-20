param(
    [string]$Distribution = 'TaranBuild'
)
$ErrorActionPreference = 'Stop'
$taranProject = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$taranWsl = Join-Path $env:ProgramFiles 'WSL\wsl.exe'
if (-not (Test-Path -LiteralPath $taranWsl)) {
    $taranWsl = (Get-Command wsl.exe -ErrorAction Stop).Source
}
$taranLinuxProject = & $taranWsl -d $Distribution -u taranbuild --exec wslpath -a -u $taranProject
if ($LASTEXITCODE -ne 0) { throw 'Cannot resolve the project path inside WSL.' }
$taranLinuxProject = ($taranLinuxProject | Out-String).Trim()
$taranLogs = Join-Path $taranProject 'build\logs'
New-Item -ItemType Directory -Force -Path $taranLogs | Out-Null
$taranLog = Join-Path $taranLogs ("sdk-build-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log')

& $taranWsl -d $Distribution -u taranbuild --exec bash `
    "$taranLinuxProject/tools/build/build-sdk.sh" "$taranLinuxProject" `
    /home/taranbuild/work/taran 2>&1 | Tee-Object -FilePath $taranLog
$taranExit = $LASTEXITCODE
if ($taranExit -ne 0) { throw "SDK build failed ($taranExit). See $taranLog" }
Write-Output "Build log: $taranLog"
