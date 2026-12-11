$ErrorActionPreference = "Stop"
$appDirs = @(
  Get-Item -LiteralPath $PSScriptRoot
  Get-ChildItem -LiteralPath $PSScriptRoot -Directory -Recurse
) | Where-Object {
  Test-Path -LiteralPath (Join-Path $_.FullName "resources\app\package.json")
}
$appDirs = @($appDirs | Where-Object {
  @(Get-ChildItem -LiteralPath $_.FullName -Filter "*.exe" -File).Count -eq 1
})
if ($appDirs.Count -ne 1) {
  throw "Could not identify one packaged application directory."
}
$appDir = $appDirs[0].FullName
$appExe = Get-ChildItem -LiteralPath $appDir -Filter "*.exe" -File | Select-Object -First 1
$permissionOutput = & icacls.exe $appDir /grant "*S-1-15-2-1:(OI)(CI)(RX)" /T /C 2>&1
$permissionText = $permissionOutput -join "`n"
if ($LASTEXITCODE -ne 0) {
  throw "Could not set Electron sandbox permissions. Check write access to the application folder."
}
Start-Process -FilePath $appExe.FullName
