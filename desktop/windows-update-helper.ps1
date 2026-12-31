param(
  [Parameter(Mandatory = $true)][string]$InstallerPath,
  [Parameter(Mandatory = $true)][string]$ApplicationPath,
  [Parameter(Mandatory = $true)][int]$ParentProcessId,
  [Parameter(Mandatory = $true)][string]$ExpectedVersion,
  [Parameter(Mandatory = $true)][string]$TemporaryDirectory
)

$ErrorActionPreference = 'Stop'
$startupArgument = '--update-install-failed'

try {
  if ($ExpectedVersion -notmatch '^\d+\.\d+\.\d+$') {
    throw 'The requested application version is invalid.'
  }

  $parentProcess = Get-Process -Id $ParentProcessId -ErrorAction SilentlyContinue
  if ($parentProcess) {
    $parentProcess.WaitForExit()
  }

  $installer = Start-Process -FilePath $InstallerPath -PassThru -Wait
  if ($installer.ExitCode -eq 0) {
    $startupArgument = "--update-installed=$ExpectedVersion"
  }
} catch {
  $startupArgument = '--update-install-failed'
} finally {
  if (Test-Path -LiteralPath $TemporaryDirectory) {
    Remove-Item -LiteralPath $TemporaryDirectory -Recurse -Force -ErrorAction SilentlyContinue
  }
}

Start-Process -FilePath $ApplicationPath -ArgumentList $startupArgument
