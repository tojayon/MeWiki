# MeGit foreground entry point. No arguments are required.
# The existing launcher prepares dependencies, builds, and serves on loopback.
$ErrorActionPreference = 'Stop'

try {
    $repositoryRoot = Split-Path -Parent $PSScriptRoot
    Set-Location -LiteralPath $repositoryRoot

    $nodeCommand = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue
    if ($null -eq $nodeCommand) {
        throw 'Node.js was not found. Install Node.js 22.13 or a newer supported version, then restart MeGit so it receives the updated PATH.'
    }

    $launcherPath = Join-Path $PSScriptRoot 'start-mewiki.mjs'
    if (-not (Test-Path -LiteralPath $launcherPath -PathType Leaf)) {
        throw "MeWiki launcher was not found: $launcherPath"
    }

    Write-Host 'Starting MeWiki in the foreground. Dependency setup and build may take longer than 30 seconds.'
    Write-Host 'Application URL: http://127.0.0.1:5280'

    & $nodeCommand.Source $launcherPath --no-open
    $applicationExitCode = $LASTEXITCODE
    if ($null -eq $applicationExitCode) {
        throw 'The MeWiki launcher did not return an exit code.'
    }
    if ($applicationExitCode -ne 0) {
        [Console]::Error.WriteLine("MeWiki exited with code $applicationExitCode. See the startup output above for details.")
    }
    exit $applicationExitCode
}
catch {
    [Console]::Error.WriteLine(('MeWiki startup failed: ' + $_.Exception.Message))
    exit 1
}
