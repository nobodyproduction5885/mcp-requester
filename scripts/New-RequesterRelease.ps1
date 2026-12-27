#requires -Version 7.4
<#
.SYNOPSIS
Builds the curated source-complete Requester release ZIP from one exact Git head.
.DESCRIPTION
This is the final source-artifact path. It deliberately does not use npm pack:
Requester release verification requires package-lock.json and source/test files,
while npm package tarballs use a different runtime-oriented file set.

The caller must build dist from the exact source first. This script checks the
tracked Git state, stages only explicitly approved tracked paths and compiled outputs, excludes live dogfood and
task-owned evidence/configuration, runs artifact-mode verification inside the
staging tree, then creates a ZIP outside the repository.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('^[0-9a-fA-F]{40}$')]
    [string]$ExpectedHead,

    [Parameter(Mandatory)]
    [ValidateNotNullOrEmpty()]
    [string]$OutputDirectory
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$Repo = Split-Path -Parent $PSScriptRoot
$Repo = [System.IO.Path]::GetFullPath($Repo)
$OutputDirectory = [System.IO.Path]::GetFullPath($OutputDirectory)

$repoPrefix = $Repo.TrimEnd([System.IO.Path]::DirectorySeparatorChar, [System.IO.Path]::AltDirectorySeparatorChar) +
    [System.IO.Path]::DirectorySeparatorChar
if ($OutputDirectory.StartsWith($repoPrefix, [System.StringComparison]::OrdinalIgnoreCase) -or
    $OutputDirectory.Equals($Repo, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw 'Release output must be outside the repository.'
}

function Resolve-ApplicationPath {
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Name
    )

    # Get-Command can return more than one Application when PATH contains
    # duplicate installations. Select the first result to match PowerShell's
    # command-resolution ordering, and invoke one concrete executable path.
    $Command = Get-Command $Name -CommandType Application -ErrorAction Stop |
        Select-Object -First 1

    if ($null -eq $Command -or [string]::IsNullOrWhiteSpace([string]$Command.Source)) {
        throw "Unable to resolve application executable: $Name"
    }

    $Source = [string]$Command.Source
    if (-not (Test-Path -LiteralPath $Source -PathType Leaf)) {
        throw "Resolved application executable does not exist: $Source"
    }

    return $Source
}

$Git = Resolve-ApplicationPath 'git'
$Node = Resolve-ApplicationPath 'node'

function Invoke-GitText {
    param([string[]]$Arguments)
    $output = & $Git -C $Repo @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "git failed: $($Arguments -join ' ')"
    }
    return ($output -join "`n").Trim()
}

$Head = Invoke-GitText @('rev-parse', 'HEAD')
if ($Head -ne $ExpectedHead.ToLowerInvariant()) {
    throw "Requester HEAD mismatch. Expected $ExpectedHead, found $Head."
}

& $Git -C $Repo diff --quiet
if ($LASTEXITCODE -ne 0) { throw 'Tracked working-tree changes are present.' }
& $Git -C $Repo diff --cached --quiet
if ($LASTEXITCODE -ne 0) { throw 'Staged tracked changes are present.' }

$PackagePath = Join-Path $Repo 'package.json'
$LockPath = Join-Path $Repo 'package-lock.json'
$Package = Get-Content -LiteralPath $PackagePath -Raw | ConvertFrom-Json
if ($Package.name -ne 'mcp-requester') { throw 'Unexpected package identity.' }
if (-not (Test-Path -LiteralPath $LockPath -PathType Leaf)) { throw 'package-lock.json is required.' }

foreach ($requiredDist in @('dist/service.js', 'dist/mcp.js', 'dist/cli.js', 'dist/scripts/verify-package.js')) {
    if (-not (Test-Path -LiteralPath (Join-Path $Repo $requiredDist) -PathType Leaf)) {
        throw "Compiled exact-source output is missing: $requiredDist. Build the accepted source before packaging."
    }
}

$StageBase = Join-Path ([System.IO.Path]::GetTempPath()) ('mcp-requester-release-' + [guid]::NewGuid().ToString('N'))
$Stage = Join-Path $StageBase ("mcp-requester-$($Package.version)")
$null = New-Item -ItemType Directory -Path $Stage -Force

try {
    # The working tree may contain ignored/untracked local files. Stage only
    # explicitly allowed Git-tracked repository inputs, never whole directories.
    $RootFiles = @(
        '.env.example',
        '.node-version',
        'AGENTS.md',
        'CHANGELOG.md',
        'README.md',
        'REPO-CAPABILITIES.json',
        'START-HERE.md',
        'package.json',
        'package-lock.json',
        'runtime-policy.json',
        'tsconfig.json',
        'tsconfig.adapters.json'
    )
    $TrackedDirectories = @(
        'src',
        'sql',
        'skills',
        'docs',
        'tests',
        'scripts',
        'samples/codex'
    )
    $SafeSamples = @(
        'samples/projects.json',
        'samples/request.json',
        'samples/host-config.example.json'
    )
    $AllTrackedFiles = @(& $Git -C $Repo -c core.quotePath=false ls-files --cached)
    if ($LASTEXITCODE -ne 0 -or $AllTrackedFiles.Count -eq 0) {
        throw 'Cannot enumerate Git-tracked release input paths.'
    }

    $TrackedSet = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::Ordinal)
    foreach ($entry in $AllTrackedFiles) {
        $relativePath = [string]$entry
        # A quoted/escaped, absolute, traversal or control-character path must
        # never be interpreted as an archive path by this release builder.
        if ([string]::IsNullOrWhiteSpace($relativePath) -or
            $relativePath -match '(^/|\\|["\x00-\x1f]|(^|/)\.\.(/|$))') {
            throw 'Unsupported Git-tracked release path; inspect the source checkout.'
        }
        $null = $TrackedSet.Add($relativePath)
    }

    function Copy-ReleaseInput {
        param([Parameter(Mandatory)][string]$RelativePath)
        $source = Join-Path $Repo $RelativePath
        if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
            throw "Required release input is missing: $RelativePath"
        }
        $item = Get-Item -LiteralPath $source -Force
        if ($item.Attributes.HasFlag([System.IO.FileAttributes]::ReparsePoint)) {
            throw "Release input must not be a symbolic link: $RelativePath"
        }
        $destination = Join-Path $Stage $RelativePath
        $null = New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force
        Copy-Item -LiteralPath $source -Destination $destination -Force
    }

    foreach ($path in ($RootFiles + $SafeSamples)) {
        if (-not $TrackedSet.Contains($path)) {
            throw "Required release file is not Git-tracked: $path"
        }
        Copy-ReleaseInput -RelativePath $path
    }

    foreach ($directory in $TrackedDirectories) {
        $copied = 0
        foreach ($path in $AllTrackedFiles) {
            if (([string]$path).StartsWith("$directory/", [System.StringComparison]::Ordinal)) {
                Copy-ReleaseInput -RelativePath ([string]$path)
                $copied++
            }
        }
        if ($copied -eq 0) {
            throw "No Git-tracked files found in required release directory: $directory"
        }
    }

    # TypeScript declaration + sourceMap outputs are the only generated files
    # shipped from dist/. Do not include stale or arbitrary local dist entries.
    $CompiledSources = @($AllTrackedFiles | Where-Object {
        ([string]$_).StartsWith('src/', [System.StringComparison]::Ordinal) -and
        ([string]$_).EndsWith('.ts', [System.StringComparison]::Ordinal) -and
        -not ([string]$_).EndsWith('.d.ts', [System.StringComparison]::Ordinal)
    })
    if ($CompiledSources.Count -eq 0) {
        throw 'No Git-tracked TypeScript compilation sources found.'
    }
    foreach ($sourcePath in $CompiledSources) {
        $stem = ([string]$sourcePath).Substring(4) -replace '\.ts$', ''
        foreach ($suffix in @('.js', '.js.map', '.d.ts')) {
            Copy-ReleaseInput -RelativePath "dist/$stem$suffix"
        }
    }

    $Provenance = [ordered]@{
        schemaVersion = 1
        artifactKind = 'requester-source-release'
        package = $Package.name
        version = $Package.version
        sourceHead = $Head
        packageLockSha256 = (Get-FileHash -LiteralPath $LockPath -Algorithm SHA256).Hash.ToLowerInvariant()
        excluded = @(
            'node_modules',
            '.git',
            '.codex',
            '.local',
            'evidence',
            'samples/dogfood',
            'live databases and credentials'
        )
    }
    $Provenance | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $Stage 'RELEASE-PROVENANCE.json') -Encoding utf8NoBOM

    & $Node (Join-Path $Stage 'dist/scripts/verify-package.js') --mode artifact
    if ($LASTEXITCODE -ne 0) {
        throw 'Artifact-mode package verification failed in the staged release tree.'
    }

    $null = New-Item -ItemType Directory -Path $OutputDirectory -Force
    $Artifact = Join-Path $OutputDirectory ("mcp-requester-$($Package.version)-source-$($Head.Substring(0, 7)).zip")
    if (Test-Path -LiteralPath $Artifact) {
        throw "Refusing to overwrite existing release artifact: $Artifact"
    }

    Compress-Archive -LiteralPath $Stage -DestinationPath $Artifact -CompressionLevel Optimal
    $ArtifactHash = (Get-FileHash -LiteralPath $Artifact -Algorithm SHA256).Hash.ToLowerInvariant()

    [pscustomobject]@{
        SourceHead = $Head
        Artifact = $Artifact
        ArtifactSha256 = $ArtifactHash
        PackageLockSha256 = $Provenance.packageLockSha256
        Verification = 'ARTIFACT_PASS'
        Privacy = 'CURATED_PATHS_PASS'
    }
}
finally {
    Remove-Item -LiteralPath $StageBase -Recurse -Force -ErrorAction SilentlyContinue
}
