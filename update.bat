@echo off
chcp 65001 >nul
title Jira Bug Helper - Updater
set "TARGET_DIR=%~dp0"
if "%TARGET_DIR:~-1%"=="\" set "TARGET_DIR=%TARGET_DIR:~0,-1%"

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference = 'Stop';" ^
  "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;" ^
  "$targetDir = $env:TARGET_DIR;" ^
  "$zipUrl = 'https://github.com/Asiyaka/jira-bug-extension/archive/refs/heads/main.zip';" ^
  "function Get-ManifestVersion($dir) { $p = Join-Path $dir 'manifest.json'; if (Test-Path $p) { try { return (Get-Content -Raw -Encoding UTF8 $p | ConvertFrom-Json).version } catch { return 'unknown' } } return 'unknown' };" ^
  "$oldVer = Get-ManifestVersion $targetDir;" ^
  "Write-Host '============================================' -ForegroundColor Cyan;" ^
  "Write-Host '  Jira Bug Helper - One-Click Updater' -ForegroundColor Cyan;" ^
  "Write-Host '============================================' -ForegroundColor Cyan;" ^
  "Write-Host ('Target folder : ' + $targetDir);" ^
  "Write-Host ('Current ver   : v' + $oldVer);" ^
  "Write-Host '';" ^
  "$exitCode = 0;" ^
  "try {" ^
  "  $hasGitDir = Test-Path (Join-Path $targetDir '.git');" ^
  "  $hasGitCmd = $null -ne (Get-Command git -ErrorAction SilentlyContinue);" ^
  "  if ($hasGitDir -and $hasGitCmd) {" ^
  "    Write-Host '[Mode] Git detected -> running git pull --ff-only origin main ...' -ForegroundColor Yellow;" ^
  "    Push-Location $targetDir;" ^
  "    try {" ^
  "      & git pull --ff-only origin main;" ^
  "      if ($LASTEXITCODE -ne 0) { throw 'git pull failed. If you modified local files, please stash/commit or re-download ZIP.' }" ^
  "    } finally { Pop-Location }" ^
  "  } else {" ^
  "    Write-Host '[Mode] ZIP mode (no Git needed) -> downloading latest main.zip ...' -ForegroundColor Yellow;" ^
  "    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12;" ^
  "    $tmpRoot = Join-Path $env:TEMP ('jira-bug-ext-upd-' + [Guid]::NewGuid().ToString('N'));" ^
  "    $zipPath = Join-Path $tmpRoot 'main.zip';" ^
  "    $extractDir = Join-Path $tmpRoot 'extracted';" ^
  "    New-Item -ItemType Directory -Path $extractDir -Force | Out-Null;" ^
  "    try {" ^
  "      Invoke-WebRequest -Uri $zipUrl -OutFile $zipPath -UseBasicParsing;" ^
  "      Write-Host 'Extracting archive ...';" ^
  "      Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force;" ^
  "      $srcRoot = Get-ChildItem -Path $extractDir -Directory | Select-Object -First 1;" ^
  "      if (-not $srcRoot -or -not (Test-Path (Join-Path $srcRoot.FullName 'manifest.json'))) { throw 'Invalid archive structure: manifest.json not found.' }" ^
  "      Write-Host 'Updating local extension files ...';" ^
  "      Get-ChildItem -Path $srcRoot.FullName -Force | Where-Object { $_.Name -ne '.git' } | ForEach-Object {" ^
  "        Copy-Item -Path $_.FullName -Destination $targetDir -Recurse -Force;" ^
  "      };" ^
  "    } finally { if (Test-Path $tmpRoot) { Remove-Item -Path $tmpRoot -Recurse -Force -ErrorAction SilentlyContinue } }" ^
  "  };" ^
  "  $newVer = Get-ManifestVersion $targetDir;" ^
  "  Write-Host '';" ^
  "  if ($oldVer -eq $newVer) {" ^
  "    Write-Host ('[OK] Update complete! Version: v' + $newVer + ' (already latest)') -ForegroundColor Green;" ^
  "  } else {" ^
  "    Write-Host ('[OK] Update complete! Version: v' + $oldVer + ' -> v' + $newVer) -ForegroundColor Green;" ^
  "  };" ^
  "  Write-Host 'Next step: Go back to Chrome side panel and click [Reload] (or refresh in chrome://extensions).' -ForegroundColor Cyan;" ^
  "} catch {" ^
  "  $exitCode = 1;" ^
  "  Write-Host '';" ^
  "  Write-Host ('[ERROR] Update failed: ' + $_.Exception.Message) -ForegroundColor Red;" ^
  "  Write-Host 'Tip: Check your network access to github.com, or download the ZIP manually from GitHub.' -ForegroundColor DarkYellow;" ^
  "};" ^
  "Write-Host '';" ^
  "Write-Host 'Press any key to close...' -NoNewline;" ^
  "try { $null = $Host.UI.RawUI.ReadKey('NoEcho,IncludeKeyDown') } catch {};" ^
  "exit $exitCode" & exit /b %ERRORLEVEL%
