param([Parameter(Mandatory=$true)][string]$InputPath)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

function Report($data) { ConvertTo-Json -InputObject $data -Depth 8 -Compress }

try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $FileType = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
    $StreamType = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
    $MemoryType = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
    $PdfType = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType=WindowsRuntime]
    $OptionsType = [Windows.Data.Pdf.PdfPageRenderOptions, Windows.Data.Pdf, ContentType=WindowsRuntime]
    $DecoderType = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
    $TransformType = [Windows.Graphics.Imaging.BitmapTransform, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
    $BitmapType = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
    $BufferType = [Windows.Storage.Streams.Buffer, Windows.Storage.Streams, ContentType=WindowsRuntime]
    $EngineType = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
    $ResultType = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType=WindowsRuntime]
    $LanguageType = [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime]
    $methods = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
    $asResult = ($methods | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
    $asAction = ($methods | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]
    function Await($operation, [type]$result) {
        $task = $asResult.MakeGenericMethod($result).Invoke($null, @($operation))
        $task.Wait(-1) | Out-Null
        return ,$task.Result
    }
    $engine = $EngineType::TryCreateFromLanguage($LanguageType::new('zh-Hans-CN'))
    if ($null -eq $engine) { Report @{ ok=$false; error='language' }; exit 0 }
    $limit = [Math]::Min(3600, [int]$EngineType::MaxImageDimension)
    $contrastAvailable = $false
    try {
        Add-Type -TypeDefinition @"
using System;
public static class ScheduleContrast {
    public static byte[] Convert(byte[] pixels, int width, int height) {
        if (pixels.Length != width * height * 4) return null;
        int block = 16, cols = (width + block - 1) / block, rows = (height + block - 1) / block;
        bool[] colored = new bool[cols * rows]; int count = 0;
        for (int by = 0; by < rows; ++by) for (int bx = 0; bx < cols; ++bx) {
            int hits = 0, samples = 0;
            for (int dy = -8; dy < 24; dy += 6) for (int dx = -8; dx < 24; dx += 6) {
                int y = by * block + dy, x = bx * block + dx;
                if (y < 0 || y >= height || x < 0 || x >= width) continue;
                int p = (y * width + x) * 4;
                int min = Math.Min(pixels[p], Math.Min(pixels[p + 1], pixels[p + 2]));
                int max = Math.Max(pixels[p], Math.Max(pixels[p + 1], pixels[p + 2]));
                if (max - min >= 50 && min < 175) ++hits;
                ++samples;
            }
            if (hits * 5 > samples * 3) { colored[by * cols + bx] = true; ++count; }
        }
        if (count < cols * rows / 18) return null;
        byte[] corrected = (byte[])pixels.Clone();
        for (int y = 0; y < height; ++y) for (int x = 0; x < width; ++x) {
            if (!colored[(y / block) * cols + x / block]) continue;
            int p = (y * width + x) * 4;
            int min = Math.Min(pixels[p], Math.Min(pixels[p + 1], pixels[p + 2]));
            int max = Math.Max(pixels[p], Math.Max(pixels[p + 1], pixels[p + 2]));
            int shade = max - min < 48 && min > 178 ? Math.Max(0, 250 - ((min - 178) * 6)) : 255;
            corrected[p] = corrected[p + 1] = corrected[p + 2] = (byte)shade;
            corrected[p + 3] = 255;
        }
        return corrected;
    }
}
"@
        $contrastAvailable = $true
    } catch {}
    function Get-Words($bitmap) {
        $result = Await ($engine.RecognizeAsync($bitmap)) $ResultType
        foreach ($line in $result.Lines) {
            foreach ($word in $line.Words) {
                $box = $word.BoundingRect
                ,@($box.X, $box.Y, $box.Width, $box.Height, $word.Text)
            }
        }
    }
    function Read-Page($stream, [bool]$detailPass) {
        $decoder = Await ($DecoderType::CreateAsync($stream)) $DecoderType
        $transform = $TransformType::new()
        $scale = [Math]::Min(2.0, $limit / [double][Math]::Max($decoder.PixelWidth, $decoder.PixelHeight))
        if ([Math]::Abs(1.0 - $scale) -gt 0.02) {
            $transform.ScaledWidth = [uint32][Math]::Max(1, [Math]::Floor($scale * $decoder.PixelWidth))
            $transform.ScaledHeight = [uint32][Math]::Max(1, [Math]::Floor($scale * $decoder.PixelHeight))
            $transform.InterpolationMode = 2
        }
        $bitmap = Await ($decoder.GetSoftwareBitmapAsync(87, 2, $transform, 1, 0)) $BitmapType
        try {
            $pageResult = @{ width=$bitmap.PixelWidth; height=$bitmap.PixelHeight; words=@((Get-Words $bitmap)) }
            if ($detailPass -and $decoder.PixelWidth -gt 1300 -and $decoder.PixelWidth -gt $decoder.PixelHeight -and $decoder.PixelHeight -lt 1800) {
                try { $detailWords = @(foreach ($i in 0..3) {
                    $left = [int][Math]::Floor($i * $decoder.PixelWidth / 4)
                    $right = [int][Math]::Ceiling(($i + 1) * $decoder.PixelWidth / 4)
                    $margin = [int][Math]::Min(110, $decoder.PixelWidth / 16)
                    $cropLeft = [Math]::Max(0, $left - $margin)
                    $cropRight = [Math]::Min([int]$decoder.PixelWidth, $right + $margin)
                    $factor = [Math]::Min(3.0, $limit / [double]$decoder.PixelHeight)
                    $part = $TransformType::new()
                    $part.ScaledWidth = [uint32][Math]::Floor($factor * $decoder.PixelWidth)
                    $part.ScaledHeight = [uint32][Math]::Floor($factor * $decoder.PixelHeight)
                    $bounds = [Windows.Graphics.Imaging.BitmapBounds, Windows.Graphics.Imaging, ContentType=WindowsRuntime]::new()
                    $bounds.X = [uint32][Math]::Floor($cropLeft * $factor)
                    $bounds.Width = [uint32]([Math]::Floor($cropRight * $factor) - $bounds.X)
                    $bounds.Height = $part.ScaledHeight
                    $part.Bounds = $bounds
                    $part.InterpolationMode = 2
                    $piece = Await ($decoder.GetSoftwareBitmapAsync(87, 2, $part, 1, 0)) $BitmapType
                    try {
                        foreach ($word in (Get-Words $piece)) {
                            $origin = ($bounds.X + $word[0]) / $factor
                            $center = $origin + $word[2] / (2 * $factor)
                            if ($center -lt $left -or $center -ge $right) { continue }
                            ,@(($origin * $bitmap.PixelWidth / $decoder.PixelWidth), ($word[1] * $bitmap.PixelHeight / $part.ScaledHeight),
                                ($word[2] * $bitmap.PixelWidth / $part.ScaledWidth), ($word[3] * $bitmap.PixelHeight / $part.ScaledHeight), $word[4])
                        }
                    } finally { $piece.Dispose() }
                })
                $pageResult.detail = $detailWords } catch {}
            }
            if ($contrastAvailable) {
                try {
                    $buffer = $BufferType::new([uint32]($bitmap.PixelWidth * $bitmap.PixelHeight * 4))
                    $bitmap.CopyToBuffer($buffer)
                    $bytes = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::ToArray($buffer)
                    $corrected = [ScheduleContrast]::Convert($bytes, $bitmap.PixelWidth, $bitmap.PixelHeight)
                    if ($null -ne $corrected) {
                        $fixed = $BitmapType::new(87, $bitmap.PixelWidth, $bitmap.PixelHeight, 2)
                        try {
                            $fixed.CopyFromBuffer([System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer($corrected))
                            $pageResult.contrast = @((Get-Words $fixed))
                        } finally { $fixed.Dispose() }
                    }
                } catch {}
            }
            return $pageResult
        } finally { $bitmap.Dispose() }
    }

    $file = Await ($FileType::GetFileFromPathAsync([IO.Path]::GetFullPath($InputPath))) $FileType
    if ([IO.Path]::GetExtension($InputPath) -ieq '.pdf') {
        try { $pdf = Await ($PdfType::LoadFromFileAsync($file)) $PdfType }
        catch { Report @{ ok=$false; error='pdf' }; exit 0 }
        $count = [Math]::Min(12, [int]$pdf.PageCount)
        $pages = @(for ($i = 0; $i -lt $count; $i++) {
            $page = $pdf.GetPage($i)
            $stream = $MemoryType::new()
            try {
                $options = $OptionsType::new()
                $squareScale = [Math]::Min($limit, 3100) / [Math]::Max($page.Size.Width, $page.Size.Height)
                $options.DestinationWidth = [uint32][Math]::Max(1, [Math]::Floor($page.Size.Width * $squareScale))
                $options.DestinationHeight = [uint32][Math]::Max(1, [Math]::Floor($page.Size.Height * $squareScale))
                $render = $asAction.Invoke($null, @($page.RenderToStreamAsync($stream, $options)))
                $render.Wait(-1) | Out-Null
                $stream.Seek(0)
                $normal = Read-Page $stream $false
                if ($page.Size.Height -gt $page.Size.Width * 1.25) {
                    $cropped = $MemoryType::new()
                    try {
                        $cropOptions = $OptionsType::new()
                        $bounds = $cropOptions.SourceRect
                        $bounds.X = 0
                        $bounds.Y = 0
                        $bounds.Width = $page.Size.Width
                        $bounds.Height = $page.Size.Height * .56
                        $cropOptions.SourceRect = $bounds
                        $cropOptions.DestinationWidth = [uint32]$limit
                        $cropOptions.DestinationHeight = [uint32][Math]::Floor($limit * $bounds.Height / $bounds.Width)
                        $render = $asAction.Invoke($null, @($page.RenderToStreamAsync($cropped, $cropOptions)))
                        $render.Wait(-1) | Out-Null
                        $cropped.Seek(0)
                        $normal.crop = Read-Page $cropped $false
                    } catch {} finally { $cropped.Dispose() }
                }
                $normal
            } finally { $stream.Dispose(); $page.Dispose() }
        })
        Report @{ ok=$true; pages=$pages; omitted=([int]$pdf.PageCount - $count) }
    } else {
        $stream = Await ($file.OpenAsync(0)) $StreamType
        try { Report @{ ok=$true; pages=@((Read-Page $stream $true)); omitted=0 } }
        finally { $stream.Dispose() }
    }
} catch {
    Report @{ ok=$false; error='native'; detail=$_.Exception.GetBaseException().GetType().Name }
}
