$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  throw 'Install Node.js with npm first. See README-WIN11.md for the supported application toolchain.'
}
& node --version
& npm --version
$multrinNodeVersion = [version](& node -p "process.versions.node")
if ($multrinNodeVersion.Major -ne 24 -or $multrinNodeVersion -lt [version]'24.15.0') {
  throw 'Use Node.js 24 LTS (24.15.0 or newer) for this source branch.'
}
& npm ci --ignore-scripts
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed. Save the console log for diagnosis.' }
& npm rebuild electron uiohook-napi
if ($LASTEXITCODE -ne 0) { throw 'Runtime setup failed.' }
& npm run rebuild
if ($LASTEXITCODE -ne 0) { throw 'Native module rebuild failed. Save the console log for diagnosis.' }
& npm test
if ($LASTEXITCODE -ne 0) { throw 'Regression tests failed.' }
& npm run test:renderer
if ($LASTEXITCODE -ne 0) { throw 'Renderer runtime checks failed.' }
& npm run package-win-local
if ($LASTEXITCODE -ne 0) { throw 'Windows packaging failed. Save the console log for diagnosis.' }
Write-Host 'Build completed. See dist/ for the Windows packages.'
