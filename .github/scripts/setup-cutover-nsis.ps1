$ErrorActionPreference = 'Stop'

# Use the same pinned NSIS distribution as the Tauri Windows bundler.
$tools = Join-Path $env:RUNNER_TEMP 'tavern-born-cutover-nsis'
$archive = Join-Path $tools 'nsis-3.13.zip'
New-Item -ItemType Directory -Path $tools | Out-Null
Invoke-WebRequest -Uri 'https://github.com/tauri-apps/binary-releases/releases/download/nsis-3.13/nsis-3.13.zip' -OutFile $archive
$expected = 'BA63DFFC4410EE89193E1CB5A41989991BD77C61068DA17E3156D136B7B0B3D8'
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -cne $expected) {
    throw 'The NSIS compiler archive digest does not match the Tauri release.'
}
Expand-Archive -LiteralPath $archive -DestinationPath $tools
$compilerDirectory = Join-Path $tools 'nsis-3.13'
if (-not (Test-Path -LiteralPath (Join-Path $compilerDirectory 'makensis.exe') -PathType Leaf)) {
    throw 'The NSIS archive did not contain the pinned compiler.'
}
"NSIS_PATH=$compilerDirectory" >> $env:GITHUB_ENV
