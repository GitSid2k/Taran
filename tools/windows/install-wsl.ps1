param(
    [string]$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
)
$ErrorActionPreference = 'Stop'
$taranLogs = Join-Path $ProjectRoot 'build\logs'
New-Item -ItemType Directory -Force -Path $taranLogs | Out-Null
$taranResultPath = Join-Path $taranLogs 'wsl-install-result.json'
$taranResult = [ordered]@{
    status = 'running'
    wslVersion = '3.0.3'
    restartNeeded = $false
}

try {
    $taranPrincipal = [Security.Principal.WindowsPrincipal]::new(
        [Security.Principal.WindowsIdentity]::GetCurrent())
    if (-not $taranPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Run this script as Administrator. It does not restart Windows.'
    }
    $taranInstaller = Join-Path $ProjectRoot 'build\downloads\wsl.3.0.3.0.x64.msi'
    $taranHash = (Get-FileHash -LiteralPath $taranInstaller -Algorithm SHA256).Hash.ToLower()
    if ($taranHash -ne 'ae977286974255bd26bf925f00f40f5692c6b2084155cbc0563c09aea091f211') {
        throw 'WSL installer checksum does not match the pinned Microsoft release.'
    }
    $taranSignature = Get-AuthenticodeSignature -LiteralPath $taranInstaller
    if ($taranSignature.Status -ne 'Valid' -or
        $taranSignature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') {
        throw 'The WSL installer does not have a valid Microsoft signature.'
    }

    $taranMsiLog = Join-Path $taranLogs 'wsl-msi.log'
    $taranProcess = Start-Process -FilePath 'msiexec.exe' -WindowStyle Hidden -Wait -PassThru `
        -ArgumentList "/i `"$taranInstaller`" /qn /norestart /l*v `"$taranMsiLog`""
    $taranResult.msiExitCode = $taranProcess.ExitCode
    if ($taranProcess.ExitCode -notin @(0, 3010)) {
        throw "WSL MSI failed with exit code $($taranProcess.ExitCode). See wsl-msi.log."
    }
    if ($taranProcess.ExitCode -eq 3010) { $taranResult.restartNeeded = $true }

    $taranFeature = Get-WindowsOptionalFeature -Online -FeatureName VirtualMachinePlatform
    if ($taranFeature.State -eq 'Enabled') {
        $taranResult.virtualMachinePlatform = 'Enabled'
    } elseif ($taranFeature.State -eq 'EnablePending') {
        $taranResult.virtualMachinePlatform = 'EnablePending'
        $taranResult.restartNeeded = $true
    } else {
        $taranEnabled = Enable-WindowsOptionalFeature -Online `
            -FeatureName VirtualMachinePlatform -All -NoRestart
        $taranResult.virtualMachinePlatform = 'EnabledBySetup'
        if ($taranEnabled.RestartNeeded) { $taranResult.restartNeeded = $true }
    }
    $taranResult.status = 'complete'
} catch {
    $taranResult.status = 'failed'
    $taranResult.error = $_.Exception.Message
} finally {
    $taranResult | ConvertTo-Json | Set-Content -LiteralPath $taranResultPath -Encoding UTF8
}

if ($taranResult.status -eq 'failed') { exit 1 }
if ($taranResult.restartNeeded) { exit 3010 }
