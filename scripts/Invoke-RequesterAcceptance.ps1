#requires -Version 7.4
<#
.SYNOPSIS
Runs exact-checkout Requester preflight and optional local dependency acceptance.
.DESCRIPTION
Uses Nobodyworld.DevTools for repository assertions, syntax checking, JSON reads,
and bounded CLI evidence. It never changes branches, commits, starts a host,
initializes a live database, launches an agent, or changes the toolkit.
InstallAndValidate explicitly permits a local npm lockfile/dependency installation.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateNotNullOrEmpty()]
    [string]$ToolkitManifest,

    [Parameter(Mandatory)]
    [ValidatePattern('^[0-9a-fA-F]{40}$')]
    [string]$ExpectedHead,

    [switch]$InstallAndValidate
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
function Resolve-RequesterApplication {
    param([Parameter(Mandatory)][ValidateNotNullOrEmpty()][string]$Name)
    # Windows PATH may expose more than one Git, Node or npm executable.
    $command = Get-Command $Name -CommandType Application -ErrorAction Stop |
        Select-Object -First 1
    if ($null -eq $command -or [string]::IsNullOrWhiteSpace([string]$command.Source)) {
        throw "Unable to resolve required application: $Name"
    }
    $path = [string]$command.Source
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Resolved application executable does not exist: $path"
    }
    return $path
}

$Repo = Split-Path -Parent $PSScriptRoot
$ToolkitManifest = (Resolve-Path -LiteralPath $ToolkitManifest).Path
$Toolkit = Import-Module -Name $ToolkitManifest -Force -PassThru -ErrorAction Stop
foreach ($Name in @('Assert-NwRepoState', 'Test-NwScript', 'Read-NwJson', 'Invoke-NwCli')) {
    $null = Get-Command -Name $Name -Module Nobodyworld.DevTools -ErrorAction Stop
}
$Syntax = Test-NwScript -Path $PSCommandPath
if (-not $Syntax.IsValid) { throw 'Acceptance script failed PowerShell syntax validation.' }
$State = Assert-NwRepoState -Path $Repo -RequireRepository -RequireClean `
    -ForbidConflicts -ExpectedHead $ExpectedHead -ThrowOnFailure
$Manifest = Read-NwJson -Path (Join-Path $Repo 'package.json') -RequiredProperty name,version
if ($Manifest.Data.name -ne 'mcp-requester') { throw 'This is not the Requester package.' }

$EvidenceBase = if ($env:LOCALAPPDATA) {
    Join-Path $env:LOCALAPPDATA 'Nobodyworld/Requester/acceptance'
} else { Join-Path ([System.IO.Path]::GetTempPath()) 'Nobodyworld/Requester/acceptance' }
$Evidence = Join-Path $EvidenceBase ([guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $Evidence
$Steps = [System.Collections.Generic.List[object]]::new()
$Status = 'BLOCKED'
Write-Host "Evidence: $Evidence"

function Invoke-RecordedStep {
    param(
        [string]$Name,
        [string]$FilePath,
        [string[]]$Arguments,
        [int]$TimeoutSeconds = 60
    )
    Write-Host "Running $Name"
    $Result = Invoke-NwCli -FilePath $FilePath -ArgumentList $Arguments `
        -WorkingDirectory $Repo -TimeoutSeconds $TimeoutSeconds
    $Result | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath (Join-Path $Evidence "$Name.json") -Encoding utf8
    $Steps.Add([pscustomobject]@{
        Name = $Name; Succeeded = $Result.Succeeded; ExitCode = $Result.ExitCode
        TimedOut = $Result.TimedOut; OutputCaptureIncomplete = $Result.OutputCaptureIncomplete
    })
    if ($Result.StandardOutput) { Write-Host $Result.StandardOutput }
    if ($Result.StandardError) { Write-Host $Result.StandardError }
    if (-not $Result.Succeeded -or $Result.TimedOut -or $Result.OutputCaptureIncomplete) {
        throw "$Name did not complete successfully. Review its local evidence; no later step ran."
    }
    return $Result
}

try {
    $Node = Resolve-RequesterApplication 'node'
    $Git = Resolve-RequesterApplication 'git'
    $null = Invoke-RecordedStep '01-source-preflight' $Node @('scripts/preflight.mjs')
    $Status = 'PREFLIGHT_PASS'
    if ($InstallAndValidate) {
        $Status = 'BLOCKED'
        $NpmName = if ($IsWindows) { 'npm.cmd' } else { 'npm' }
        $Npm = Resolve-RequesterApplication $NpmName
        $Lock = Join-Path $Repo 'package-lock.json'
        if (-not (Test-Path -LiteralPath $Lock -PathType Leaf)) {
            $null = Invoke-RecordedStep '02-resolve-lockfile' $Npm `
                @('install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund') 600
        }
        $LockBefore = (Get-FileHash -LiteralPath $Lock -Algorithm SHA256).Hash
        $null = Invoke-RecordedStep '03-clean-install' $Npm `
            @('ci', '--ignore-scripts', '--no-audit', '--no-fund') 600
        if ((Get-FileHash -LiteralPath $Lock -Algorithm SHA256).Hash -ne $LockBefore) {
            throw 'npm ci changed the resolved lockfile.'
        }
        $null = Invoke-RecordedStep '04-full-verification' $Npm @('run', 'verify') 600
        $null = Invoke-RecordedStep '05-audit-high' $Npm @('audit', '--audit-level=high', '--json') 120
        $null = Invoke-RecordedStep '06-tracked-source' $Git @('diff', '--exit-code')
        $null = Invoke-RecordedStep '07-staged-source' $Git @('diff', '--cached', '--exit-code')
        $Untracked = Invoke-RecordedStep '08-untracked-paths' $Git @('ls-files', '--others', '--exclude-standard')
        $Unexpected = @($Untracked.StandardOutput -split '\r?\n' | Where-Object { $_ -and $_ -ne 'package-lock.json' })
        if ($Unexpected.Count -gt 0) { throw 'Unexpected untracked files were created; inspect the worktree.' }
        $null = Assert-NwRepoState -Path $Repo -RequireRepository -ForbidConflicts `
            -ExpectedHead $ExpectedHead -ThrowOnFailure
        $Status = 'LOCAL_ACCEPTANCE_PASS'
    }
}
catch {
    $Status = 'BLOCKED'
    throw
}
finally {
    $LockPath = Join-Path $Repo 'package-lock.json'
    $LockHash = if (Test-Path -LiteralPath $LockPath -PathType Leaf) {
        (Get-FileHash -LiteralPath $LockPath -Algorithm SHA256).Hash.ToLowerInvariant()
    } else { $null }
    $Summary = [ordered]@{
        status = $Status
        sourceHead = $ExpectedHead
        repository = $Repo
        powerShell = $PSVersionTable.PSVersion.ToString()
        toolkitVersion = $Toolkit.Version.ToString()
        scriptSha256 = $Syntax.SourceSha256
        packageLockSha256 = $LockHash
        installRequested = $InstallAndValidate.IsPresent
        evidenceDirectory = $Evidence
        steps = $Steps.ToArray()
        notProven = @('Intended MCP host interaction', 'Real repository dogfood', 'Published release')
    }
    $Summary | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath (Join-Path $Evidence 'summary.json') -Encoding utf8
    Write-Host "Result: $Status"
    Write-Host "Summary: $(Join-Path $Evidence 'summary.json')"
    Write-Host 'Review local logs for private paths or registry details before sharing. No commit or push was performed.'
}
