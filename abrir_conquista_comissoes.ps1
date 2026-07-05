$ErrorActionPreference = "SilentlyContinue"

$ProjectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Url = "http://127.0.0.1:8787"
$PythonBundled = "C:\Users\bruno\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe"

function Test-AppOnline {
    try {
        $response = Invoke-WebRequest -UseBasicParsing "$Url/api/summary" -TimeoutSec 2
        return $response.StatusCode -eq 200
    } catch {
        return $false
    }
}

if (-not (Test-AppOnline)) {
    $python = $PythonBundled
    if (-not (Test-Path $python)) {
        $python = "python"
    }

    Start-Process -FilePath $python -ArgumentList "server.py" -WorkingDirectory $ProjectDir -WindowStyle Hidden
    Start-Sleep -Seconds 2
}

Start-Process $Url
