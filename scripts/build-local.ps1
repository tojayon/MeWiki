$ErrorActionPreference = 'Stop'

try {
    $repositoryRoot = Split-Path -Parent $PSScriptRoot
    Set-Location -LiteralPath $repositoryRoot

    $sourceFiles = @(Get-ChildItem -LiteralPath @('src', 'server') -Recurse -File |
        Where-Object { $_.Extension -in '.ts', '.tsx', '.js', '.jsx', '.mjs', '.css' } |
        Where-Object { [Array]::IndexOf([IO.File]::ReadAllBytes($_.FullName), [byte]0) -ge 0 })
    if ($sourceFiles.Count -gt 0) {
        $paths = $sourceFiles | ForEach-Object { $_.FullName.Substring($repositoryRoot.Length + 1) }
        throw ("Source files contain invalid NUL bytes. Restore valid source before building: " + ($paths -join ', '))
    }

    $manifest = Get-Content -LiteralPath 'package.json' -Raw -Encoding UTF8 | ConvertFrom-Json
    $targetDirectory = $env:CARGO_TARGET_DIR
    if (-not $targetDirectory) {
        $targetDirectory = 'src-tauri/target'
    }
    $env:CARGO_TARGET_DIR = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($targetDirectory)

    Write-Output "Building MeWiki $($manifest.version) for Windows x64..."
    & npm.cmd --ignore-scripts --workspaces=false run desktop:build
    $buildExit = $LASTEXITCODE
    if ($buildExit -ne 0) {
        [Console]::Error.WriteLine("MeWiki desktop build exited with code $buildExit. See the build output above.")
        exit $buildExit
    }

    $bundleDirectory = Join-Path $env:CARGO_TARGET_DIR 'x86_64-pc-windows-msvc/release/bundle/nsis'
    $installer = Join-Path $bundleDirectory "MeWiki_$($manifest.version)_x64-setup.exe"
    if (-not (Test-Path -LiteralPath $installer -PathType Leaf)) {
        throw "Installer was not found: $installer"
    }

    Write-Output "Installer: $installer"
    exit 0
}
catch {
    [Console]::Error.WriteLine(('MeWiki desktop build failed: ' + $_.Exception.Message))
    exit 1
}
