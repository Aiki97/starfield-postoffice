Add-Type -AssemblyName System.Drawing
$files = @('logs\v3-closeup.png', 'logs\v2-closeup.png', 'logs\v3-settle.png')
$boxes = @(
  @(900, 180, 1300, 560, 'right sky'),
  @(60, 600, 300, 760, 'bottom-left sky'),
  @(1150, 120, 1400, 300, 'top-right empty')
)
foreach ($f in $files) {
  if (-not (Test-Path $f)) { continue }
  $b = [System.Drawing.Bitmap]::FromFile((Resolve-Path $f))
  Write-Output "$f  $($b.Width)x$($b.Height)"
  foreach ($box in $boxes) {
    $x0 = $box[0]; $y0 = $box[1]; $x1 = $box[2]; $y1 = $box[3]; $name = $box[4]
    if ($x1 -gt $b.Width) { $x1 = $b.Width }
    $sum = 0; $max = 0; $c8 = 0; $c20 = 0; $c40 = 0; $c80 = 0
    for ($y = $y0; $y -lt $y1; $y += 2) {
      for ($x = $x0; $x -lt $x1; $x += 2) {
        $c = $b.GetPixel($x, $y)
        $v = [Math]::Max($c.R, [Math]::Max($c.G, $c.B))
        $sum += $v
        if ($v -gt $max) { $max = $v }
        if ($v -gt 8) { $c8++ }
        if ($v -gt 20) { $c20++ }
        if ($v -gt 40) { $c40++ }
        if ($v -gt 80) { $c80++ }
      }
    }
    $total = [Math]::Ceiling(($x1 - $x0) / 2) * [Math]::Ceiling(($y1 - $y0) / 2)
    $avg = [Math]::Round($sum / $total, 2)
    $p8 = [Math]::Round(100 * $c8 / $total, 2)
    $p20 = [Math]::Round(100 * $c20 / $total, 2)
    $p40 = [Math]::Round(100 * $c40 / $total, 2)
    $p80 = [Math]::Round(100 * $c80 / $total, 2)
    Write-Output "  $name avg=$avg max=$max >8=$p8% >20=$p20% >40=$p40% >80=$p80%"
  }
  $b.Dispose()
}
