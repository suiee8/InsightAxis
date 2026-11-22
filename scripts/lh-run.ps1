# Lighthouse on the dashboard with Motion off (reduced motion forced), via the installed Edge.
#   powershell -NoProfile -File scripts/lh-run.ps1 mobile|desktop [url]
param([string]$Mode = "mobile", [string]$Url = "http://127.0.0.1:3000/")
$env:CHROME_PATH = "${env:ProgramFiles(x86)}/Microsoft/Edge/Application/msedge.exe"
$a = @("--yes", "lighthouse@12", $Url, "--output=json", "--output-path=artifacts/lh-$Mode.json", "--only-categories=performance,accessibility,best-practices,seo", "--chrome-flags=--headless=new --force-prefers-reduced-motion")
if ($Mode -eq "desktop") { $a += "--preset=desktop" }
& npx @a
"lighthouse exit=$LASTEXITCODE"
