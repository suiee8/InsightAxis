# Lighthouse on the dashboard with Motion off (reduced motion forced), via the installed Edge.
#   powershell -NoProfile -File scripts/lh-run.ps1 mobile|desktop [url]
param([string]$Mode = "mobile", [string]$Url = "http://127.0.0.1:3000/")
if (-not $env:CHROME_PATH) {
    $edge = Get-Command msedge.exe -ErrorAction SilentlyContinue
    if ($edge) {
        $env:CHROME_PATH = $edge.Source
    } else {
        $programDirectories = @([Environment]::GetEnvironmentVariable("ProgramFiles(x86)"), $env:ProgramFiles) | Where-Object { $_ }
        foreach ($directory in $programDirectories) {
            $candidate = Join-Path $directory "Microsoft/Edge/Application/msedge.exe"
            if (Test-Path -LiteralPath $candidate -PathType Leaf) {
                $env:CHROME_PATH = $candidate
                break
            }
        }
    }
    if (-not $env:CHROME_PATH) { throw "Set CHROME_PATH to the installed Edge executable." }
}
$a = @("--yes", "lighthouse@12", $Url, "--output=json", "--output-path=artifacts/lh-$Mode.json", "--only-categories=performance,accessibility,best-practices,seo", "--chrome-flags=--headless=new --force-prefers-reduced-motion")
if ($Mode -eq "desktop") { $a += "--preset=desktop" }
& npx @a
"lighthouse exit=$LASTEXITCODE"
