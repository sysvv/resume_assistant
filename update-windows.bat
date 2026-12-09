@set "RESUME_UPDATE_SCRIPT=%~f0"
@powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$s=[IO.File]::ReadAllText($env:RESUME_UPDATE_SCRIPT); $marker='# ' + 'POWERSHELL_PAYLOAD'; $pos=$s.IndexOf($marker); if ($pos -lt 0) { exit 1 }; Invoke-Expression $s.Substring($pos + $marker.Length)" & exit /b
# POWERSHELL_PAYLOAD
$ErrorActionPreference = 'Stop'
$repoUrl = 'https://github.com/sysvv/resume_assistant.git'
$target = Split-Path -Parent $env:RESUME_UPDATE_SCRIPT
try {
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
        throw 'Git was not found. Install Git for Windows and try again.'
    }
    if (-not (Test-Path -LiteralPath (Join-Path $target '.git'))) {
        & git -C $target init
        if ($LASTEXITCODE -ne 0) { throw 'Git initialization failed.' }
        & git -C $target remote add origin $repoUrl
        if ($LASTEXITCODE -ne 0) { throw 'Could not configure the remote.' }
    }

    $origin = & git -C $target config --get remote.origin.url
    if ($LASTEXITCODE -ne 0 -or $origin -ne $repoUrl) {
        throw 'The repository origin does not match the requested URL.'
    }
    & git -C $target rev-parse --verify --quiet HEAD | Out-Null
    $hasCommit = $LASTEXITCODE -eq 0
    if ($hasCommit) {
        & git -C $target pull --ff-only origin
        if ($LASTEXITCODE -ne 0) { throw 'Git pull failed. Check local changes and the current branch.' }
    } else {
        & git -C $target fetch origin
        if ($LASTEXITCODE -ne 0) { throw 'Git fetch failed.' }
        & git -C $target remote set-head origin --auto
        if ($LASTEXITCODE -ne 0) { throw 'Could not determine the default branch.' }
        $remoteHead = & git -C $target symbolic-ref --short refs/remotes/origin/HEAD
        if ($LASTEXITCODE -ne 0 -or -not $remoteHead.StartsWith('origin/')) {
            throw 'Could not determine the default branch.'
        }
        $branch = $remoteHead.Substring(7)
        & git -C $target reset --hard $remoteHead
        if ($LASTEXITCODE -ne 0) { throw 'Could not update project files.' }
        & git -C $target branch -M $branch
        if ($LASTEXITCODE -ne 0) { throw 'Could not name the local branch.' }
        & git -C $target branch --set-upstream-to=$remoteHead $branch
        if ($LASTEXITCODE -ne 0) { throw 'Could not configure the upstream branch.' }
    }
    Write-Host "Updated project folder: $target"
    Write-Host 'Reload the extension in chrome://extensions.'
} catch {
    Write-Host "Update failed: $_"
} finally {
    Read-Host 'Press Enter to close'
}
