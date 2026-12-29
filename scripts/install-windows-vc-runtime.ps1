$ErrorActionPreference = 'Stop'
$minimumVersion = [version]'14.44.35208.0'
$installerPath = Join-Path $env:TEMP 'extrator-vc-redist-x64.exe'
$requiredRuntimeArchitectures = @('x64')
if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') {
  $requiredRuntimeArchitectures += 'arm64'
}

function Get-InstalledRuntimeVersion([string]$architecture) {
  $registryPath = "HKLM:\SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\$architecture"
  $version = (Get-ItemProperty -Path $registryPath -Name Version -ErrorAction SilentlyContinue).Version
  if ($version) {
    return [version]$version.TrimStart('v')
  }
  return $null
}

function Test-RequiredRuntimeVersions {
  foreach ($architecture in $requiredRuntimeArchitectures) {
    $version = Get-InstalledRuntimeVersion $architecture
    if (-not $version -or $version -lt $minimumVersion) {
      return $false
    }
  }
  return $true
}

try {
  if (Test-RequiredRuntimeVersions) {
    exit 0
  }

  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  Invoke-WebRequest -Uri 'https://aka.ms/vc14/vc_redist.x64.exe' -OutFile $installerPath -UseBasicParsing
  $signature = Get-AuthenticodeSignature -FilePath $installerPath
  if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notlike '*Microsoft*') {
    throw 'The downloaded Visual C++ Redistributable does not have a valid Microsoft signature.'
  }

  $process = Start-Process -FilePath $installerPath `
    -ArgumentList '/install', '/passive', '/norestart' -Wait -PassThru
  if ($process.ExitCode -notin @(0, 3010, 1638)) {
    throw "Visual C++ Redistributable setup failed with exit code $($process.ExitCode)."
  }

  if (-not (Test-RequiredRuntimeVersions)) {
    throw 'The required Visual C++ runtime version was not installed.'
  }
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
} finally {
  Remove-Item -LiteralPath $installerPath -Force -ErrorAction SilentlyContinue
}
