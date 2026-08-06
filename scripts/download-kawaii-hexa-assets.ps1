param(
    [string]$OutputRoot = (Join-Path $PSScriptRoot "..\assets\kawaii-sushi-hexa")
)

$ErrorActionPreference = "Stop"
$sourceUrl = "https://kawaii-sushi.com/maplestory/job/hexa-skill-order/"
$sourceBase = "https://kawaii-sushi.com"

function Get-SafeFileName([string]$Name) {
    return [regex]::Replace($Name, '[<>:"/\\|?*]', '_')
}

function Get-Attribute([string]$Html, [string]$Name) {
    $match = [regex]::Match($Html, ('\b' + [regex]::Escape($Name) + '="([^"]*)"'))
    if ($match.Success) { return [System.Net.WebUtility]::HtmlDecode($match.Groups[1].Value) }
    return $null
}

New-Item -ItemType Directory -Force -Path $OutputRoot | Out-Null

$client = [System.Net.WebClient]::new()
$html = [System.Text.Encoding]::UTF8.GetString($client.DownloadData($sourceUrl))
$sections = [regex]::Matches($html, '(?s)<section class="hxg[^\"]*" id="(?<id>[^"]+)".*?</section>')
if ($sections.Count -eq 0) { throw "No job sections were found in the source page." }

$jobs = @()
foreach ($sectionMatch in $sections) {
    $section = $sectionMatch.Value
    $jobId = $sectionMatch.Groups['id'].Value
    $titleMatch = [regex]::Match($section, '<h3 class="hxg__title"[^>]*>\s*(?<name>[^<]+)')
    if (-not $titleMatch.Success) { continue }
    $jobName = [System.Net.WebUtility]::HtmlDecode($titleMatch.Groups['name'].Value.Trim())
    $jobDirectory = Join-Path $OutputRoot $jobId
    New-Item -ItemType Directory -Force -Path $jobDirectory | Out-Null

    $characterMatch = [regex]::Match($section, '<img class="hxg__chara"(?<attrs>[^>]+)>')
    $character = $null
    if ($characterMatch.Success) {
        $characterSrc = Get-Attribute $characterMatch.Groups['attrs'].Value 'src'
        if ($characterSrc) {
            $characterUrl = if ($characterSrc -match '^https?://') { $characterSrc } else { $sourceBase + $characterSrc }
            $characterFile = "character_" + (Split-Path $characterSrc -Leaf)
            Invoke-WebRequest -Uri $characterUrl -OutFile (Join-Path $jobDirectory $characterFile)
            $character = "./$characterFile"
        }
    }

    $iconFiles = @{}
    $iconCount = 0
    $bases = @{}
    foreach ($paneMatch in [regex]::Matches($section, '(?s)<div class="hxg__pane" data-pane="(?<basis>[^"]+)"[^>]*>.*?<ol class="hxg__flow"[^>]*>(?<list>.*?)</ol>')) {
        $basis = $paneMatch.Groups['basis'].Value
        $steps = @()
        foreach ($liMatch in [regex]::Matches($paneMatch.Groups['list'].Value, '(?s)<li class="hxg__cell[^\"]*"(?<attrs>[^>]*)>(?<inner>.*?)</li>')) {
            $attrs = $liMatch.Groups['attrs'].Value
            $inner = $liMatch.Groups['inner'].Value
            $label = Get-Attribute $attrs 'title'
            $imgMatch = [regex]::Match($inner, '<img class="hxg__icon"(?<imgattrs>[^>]+)>')
            if (-not $label -or -not $imgMatch.Success) { continue }
            $imgAttrs = $imgMatch.Groups['imgattrs'].Value
            $imageSrc = Get-Attribute $imgAttrs 'src'
            $skillName = Get-Attribute $imgAttrs 'alt'
            $orderMatch = [regex]::Match($label, '^(?<order>\d+)\.\s*(?<skill>.*?)\s*Lv(?<level>\d+)$')
            if (-not $orderMatch.Success) { continue }

            if (-not $iconFiles.ContainsKey($imageSrc)) {
                $iconCount++
                $extension = [IO.Path]::GetExtension((Split-Path $imageSrc -Leaf))
                if (-not $extension) { $extension = '.png' }
                $localIcon = ('{0:D3}_{1}{2}' -f $iconCount, (Get-SafeFileName ([IO.Path]::GetFileNameWithoutExtension((Split-Path $imageSrc -Leaf)))), $extension)
                $imageUrl = if ($imageSrc -match '^https?://') { $imageSrc } else { $sourceBase + $imageSrc }
                Invoke-WebRequest -Uri $imageUrl -OutFile (Join-Path $jobDirectory $localIcon)
                $iconFiles[$imageSrc] = "./$localIcon"
            }

            $romanMatch = [regex]::Match($inner, 'hxg__statroman[^>]*>\s*(?<roman>[^<]+)')
            $steps += [ordered]@{
                order = [int]$orderMatch.Groups['order'].Value
                skill = $skillName
                targetLevel = [int]$orderMatch.Groups['level'].Value
                statSlot = if ($romanMatch.Success) { $romanMatch.Groups['roman'].Value.Trim() } else { $null }
                icon = $iconFiles[$imageSrc]
                sourceIcon = $imageSrc
            }
        }
        $bases[$basis] = $steps
    }

    $jobs += [ordered]@{
        id = $jobId
        name = $jobName
        character = $character
        source = "$sourceUrl#$jobId"
        bases = $bases
    }
}

$manifest = [ordered]@{
    source = $sourceUrl
    retrievedAt = (Get-Date).ToUniversalTime().ToString('o')
    note = 'Icons are retrieved from the cited source for local prototyping. Confirm rights before republishing them.'
    jobs = $jobs
}
$manifest | ConvertTo-Json -Depth 10 | Set-Content -Encoding utf8 (Join-Path $OutputRoot 'manifest.json')
@"
# Source material

The icons and ordering data in this directory were retrieved from:

$sourceUrl

They are for local prototyping only. Obtain permission or use independently licensed assets before publishing a GitHub Pages site that redistributes them.
"@ | Set-Content -Encoding utf8 (Join-Path $OutputRoot 'SOURCE.md')

Write-Host "Downloaded $($jobs.Count) job datasets to $OutputRoot"
