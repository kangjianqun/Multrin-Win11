$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  throw 'Install Node.js with npm first. This legacy Multrin fork has not yet had its Windows toolchain validated; see README-WIN11.md.'
}
& node --version
& npm --version
& npm install
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed. Save the console log for diagnosis.' }
& npm run rebuild
if ($LASTEXITCODE -ne 0) { throw 'Native module rebuild failed. Save the console log for diagnosis.' }
& npm test
if ($LASTEXITCODE -ne 0) { throw 'Regression tests failed.' }
& npm run package-win-local
if ($LASTEXITCODE -ne 0) { throw 'Windows packaging failed. Save the console log for diagnosis.' }
Write-Host 'Build completed. See dist/ for the Windows packages.'
