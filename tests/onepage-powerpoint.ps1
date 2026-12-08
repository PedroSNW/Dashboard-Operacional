param(
    [Parameter(Mandatory)]
    [string[]] $Path
)

$ErrorActionPreference = 'Stop'
$application = New-Object -ComObject PowerPoint.Application
foreach ($item in $Path) {
    $sourcePath = (Resolve-Path -LiteralPath $item).Path
    $source = $application.Presentations.Open($sourcePath, -1, 0, 0)
    try {
        if ($source.Slides.Count -ne 1) { throw "Unexpected source slide count: $sourcePath" }
        $slide = $source.Slides.Item(1)
        $expectedShapes = $slide.Shapes.Count
        $expectedCharts = @($slide.Shapes | Where-Object { $_.HasChart -eq -1 }).Count
        if ($expectedShapes -eq 0) { throw "Empty source slide: $sourcePath" }
    } finally {
        $source.Close()
    }

    $destination = $application.Presentations.Add(0)
    try {
        $destination.PageSetup.SlideWidth = 960
        $destination.PageSetup.SlideHeight = 540
        $null = $destination.Slides.Add(1, 12)
        $count = $destination.Slides.InsertFromFile($sourcePath, 1, 1, 1)
        if ($count -ne 1 -or $destination.Slides.Count -ne 2) { throw "Slide insertion failed: $sourcePath" }

        $slide = $destination.Slides.Item(2)
        if ($slide.Shapes.Count -ne $expectedShapes) { throw "Missing objects after insertion: $sourcePath" }
        $charts = @($slide.Shapes | Where-Object { $_.HasChart -eq -1 })
        if ($charts.Count -ne $expectedCharts) { throw "Missing editable charts after insertion: $sourcePath" }
        foreach ($chart in $charts) {
            if ($chart.Chart.ChartData.IsLinked) { throw "Imported chart depends on an external workbook: $sourcePath" }
        }
        Write-Output "PASS PowerPoint $($application.Version) | $([IO.Path]::GetFileName($sourcePath)) | $expectedShapes objects | $expectedCharts native charts"
    } finally {
        $destination.Saved = -1
        $destination.Close()
    }
}
