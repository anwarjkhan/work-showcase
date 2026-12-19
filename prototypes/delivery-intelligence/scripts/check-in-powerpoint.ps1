# Checks generated slide packs in real PowerPoint (backlog B11). Windows with PowerPoint only.
#
#   npm run slides -- --scope deliverable:td-1001 --out <dir>      (and other scopes)
#   pwsh scripts/check-in-powerpoint.ps1 -Dir <dir>
#
# Opens each .pptx read-only without a window (a file PowerPoint would need to repair fails to
# open here), exports every slide to <dir>/png/<deck>/NN.png for a slide-by-slide look, and
# writes <dir>/report.txt: the fonts PowerPoint sees, any text it lays out taller or wider than
# its box, and any slide without speaker notes. Reads local files only; no network.
$ErrorActionPreference = 'Stop'
$ppt = New-Object -ComObject PowerPoint.Application
$report = @()
try {
  foreach ($file in Get-ChildItem -Path $Dir -Filter *.pptx) {
    $name = $file.BaseName
    $png = Join-Path $Dir "png\$name"
    New-Item -ItemType Directory -Force $png | Out-Null
    try {
      # Open(FileName, ReadOnly, Untitled, WithWindow)
      $pres = $ppt.Presentations.Open($file.FullName, -1, 0, 0)
    } catch {
      $report += "$name : FAILED TO OPEN: $($_.Exception.Message)"
      continue
    }
    $report += "$name : opened, $($pres.Slides.Count) slides, $([math]::Round($pres.PageSetup.SlideWidth)) x $([math]::Round($pres.PageSetup.SlideHeight)) pt"
    $fonts = @()
    for ($f = 1; $f -le $pres.Fonts.Count; $f++) { $fonts += $pres.Fonts.Item($f).Name }
    $report += "  fonts: $($fonts -join ', ')"
    foreach ($slide in $pres.Slides) {
      $i = $slide.SlideIndex
      $slide.Export((Join-Path $png ("{0:D2}.png" -f $i)), 'PNG', 1600, 900)
      foreach ($shape in $slide.Shapes) {
        if (-not $shape.HasTextFrame) { continue }
        $tf = $shape.TextFrame
        if (-not $tf.HasText) { continue }
        $tr = $tf.TextRange
        $over = $tr.BoundHeight - $shape.Height
        $wide = $tr.BoundWidth - $shape.Width
        if ($over -gt 2 -or $wide -gt 2) {
          $text = $tr.Text -replace "[\r\n]+", ' / '
          if ($text.Length -gt 70) { $text = $text.Substring(0, 70) + '...' }
          $report += ("  slide {0}: '{1}' overflows by {2:N0}pt tall, {3:N0}pt wide (box {4:N0}x{5:N0}): {6}" -f $i, $shape.Name, [math]::Max(0,$over), [math]::Max(0,$wide), $shape.Width, $shape.Height, $text)
        }
      }
      if ($slide.HasNotesPage) {
        $notes = $slide.NotesPage.Shapes.Placeholders | Where-Object { $_.PlaceholderFormat.Type -eq 2 } | Select-Object -First 1
        if (-not $notes -or -not $notes.TextFrame.HasText) { $report += "  slide ${i}: no speaker notes" }
      }
    }
    $pres.Close()
  }
} finally {
  $ppt.Quit()
  [System.Runtime.InteropServices.Marshal]::ReleaseComObject($ppt) | Out-Null
}
$report | Set-Content -Encoding utf8 (Join-Path $Dir 'report.txt')
$report
