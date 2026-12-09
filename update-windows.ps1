$ErrorActionPreference = 'Stop'
$repoUrl = 'https://github.com/sysvv/resume_assistant.git'
$target = $PSScriptRoot
$tempRoot = $null
$exitCode = 0

try {
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
        throw 'Git was not found. Install Git for Windows and try again.'
    }

    if (Test-Path -LiteralPath (Join-Path $target '.git')) {
        $origin = & git -C $target config --get remote.origin.url
        if ($LASTEXITCODE -ne 0 -or $origin -ne $repoUrl) {
            throw 'The repository origin does not match the requested URL.'
        }
        & git -C $target pull --ff-only origin
        if ($LASTEXITCODE -ne 0) { throw 'Git pull failed. Check the message above.' }
    } else {
        # A ZIP download has no Git history. Back up files before overwriting.
        $tempRoot = Join-Path ([IO.Path]::GetTempPath()) ('resume-assistant-' + [guid]::NewGuid().ToString('N'))
        $clone = Join-Path $tempRoot 'clone'
        & git clone $repoUrl $clone
        if ($LASTEXITCODE -ne 0) { throw 'Git clone failed. Check the message above.' }

        $backup = Join-Path $target ('update-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
        $files = @(Get-ChildItem -LiteralPath $clone -Recurse -File -Force | Where-Object {
            -not $_.FullName.Substring($clone.Length + 1).StartsWith('.git\', [StringComparison]::OrdinalIgnoreCase)
        })
        foreach ($file in $files) {
            $relative = $file.FullName.Substring($clone.Length + 1)
            $destination = Join-Path $target $relative
            if (Test-Path -LiteralPath $destination -PathType Container) {
                throw "Cannot replace a directory with a file: $destination"
            }
            if (Test-Path -LiteralPath $destination -PathType Leaf) {
                $backupFile = Join-Path $backup $relative
                New-Item -ItemType Directory -Force -Path (Split-Path -Parent $backupFile) | Out-Null
                Copy-Item -LiteralPath $destination -Destination $backupFile
            }
        }
        Write-Host "Backup of overwritten files: $backup"
        foreach ($file in $files) {
            $relative = $file.FullName.Substring($clone.Length + 1)
            $destination = Join-Path $target $relative
            New-Item -ItemType Directory -Force -Path (Split-Path -Parent $destination) | Out-Null
            Copy-Item -LiteralPath $file.FullName -Destination $destination -Force
        }
    }

    Write-Host "Updated project folder: $target"
    Write-Host 'Reload the extension in chrome://extensions.'
} catch {
    $exitCode = 1
    Write-Host "Update failed: $_"
    Write-Host 'If copying started, restore overwritten files from the backup shown above.'
} finally {
    if ($tempRoot -and (Test-Path -LiteralPath $tempRoot)) {
        Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
    Read-Host 'Press Enter to close'
}
exit $exitCode
