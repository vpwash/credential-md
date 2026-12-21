use image::ImageFormat;
use serde::Serialize;
use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Serialize)]
pub struct WiaScannerDevice {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Serialize)]
pub struct OcrWordBox {
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Serialize)]
pub struct OcrPageResult {
    pub image_width: f64,
    pub image_height: f64,
    pub words: Vec<OcrWordBox>,
}

fn make_temp_dir(prefix: &str) -> Result<PathBuf, String> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("{}_{}_{}", prefix, std::process::id(), stamp));
    fs::create_dir_all(&dir).map_err(|e| format!("Failed creating temp dir: {}", e))?;
    Ok(dir)
}

fn run_powershell(script: &str) -> Result<String, String> {
    let mut cmd = Command::new("powershell.exe");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-STA",
        "-Command",
        script,
    ]);
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let output = cmd
        .output()
        .map_err(|e| format!("Failed launching PowerShell: {}", e))?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

    if !output.status.success() {
        let msg = if !stderr.is_empty() {
            stderr
        } else if !stdout.is_empty() {
            stdout
        } else {
            format!("PowerShell exited with status {}", output.status)
        };
        return Err(msg);
    }

    Ok(stdout)
}

/// Lists all attached WIA (Windows Image Acquisition) scanners.
pub fn list_wia_scanners() -> Result<Vec<WiaScannerDevice>, String> {
    let script = r#"
$ErrorActionPreference = 'Stop'
$dm = New-Object -ComObject WIA.DeviceManager
$out = @()
foreach ($info in $dm.DeviceInfos) {
    if ($info.Type -eq 1) {
        $name = ""
        try { $name = $info.Properties("Name").Value } catch { $name = "Scanner" }
        $out += [PSCustomObject]@{ id = $info.DeviceID; name = $name }
    }
}
if ($out.Count -eq 0) { Write-Output "[]" } else { $out | ConvertTo-Json -Compress -AsArray }
"#;
    // Note: PowerShell 5.1 does not support -AsArray on ConvertTo-Json, so handle single object vs array in Rust.
    let ps51_script = script.replace("-AsArray", "");
    let raw = run_powershell(&ps51_script)?;
    if raw.is_empty() || raw == "[]" {
        return Ok(Vec::new());
    }
    let val: serde_json::Value =
        serde_json::from_str(&raw).map_err(|e| format!("Failed parsing scanner list: {}", e))?;
    let mut devices = Vec::new();
    match val {
        serde_json::Value::Array(arr) => {
            for item in arr {
                devices.push(WiaScannerDevice {
                    id: item.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    name: item
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("WIA Scanner")
                        .to_string(),
                });
            }
        }
        serde_json::Value::Object(_) => {
            devices.push(WiaScannerDevice {
                id: val.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                name: val
                    .get("name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("WIA Scanner")
                    .to_string(),
            });
        }
        _ => {}
    }
    Ok(devices)
}

/// Scans one or more full US Letter (8.5" x 11") pages from a WIA scanner and returns each page as PNG bytes.
/// - `use_feeder = false`: scans 1 full page from the flatbed (falling back to the Windows WIA dialog if needed).
/// - `use_feeder = true`: scans all full pages from the ADF document feeder until empty.
pub fn scan_wia_pages(
    device_id: Option<String>,
    use_feeder: bool,
    dpi: u32,
) -> Result<Vec<Vec<u8>>, String> {
    let temp_dir = make_temp_dir("credtrack_wia")?;
    let temp_dir_str = temp_dir.to_string_lossy().replace('\'', "''");
    let dev_id_escaped = device_id.unwrap_or_default().replace('\'', "''");
    let clamped_dpi = dpi.clamp(100, 600);
    let feeder_flag = if use_feeder { "$true" } else { "$false" };

    let script = format!(
        r#"
$ErrorActionPreference = 'Stop'
$outDir = '{out_dir}'
$targetId = '{dev_id}'
$dpi = {dpi}
$useFeeder = {use_feeder}

function Set-WiaProp($props, [string]$id, $val) {{
    try {{
        $p = $props.Item($id)
        if ($null -ne $p -and -not $p.IsReadOnly) {{
            $p.Value = $val
            return $true
        }}
    }} catch {{}}
    return $false
}}

function Set-WiaFullExtent($props, [string]$id, [int]$target) {{
    try {{
        $p = $props.Item($id)
        if ($null -eq $p -or $p.IsReadOnly) {{ return }}
        $max = 0
        try {{ $max = [int]$p.SubTypeMax }} catch {{ $max = 0 }}
        $val = $target
        if ($max -gt 0 -and $val -gt $max) {{ $val = $max }}
        try {{
            $p.Value = $val
        }} catch {{
            if ($max -gt 0) {{
                try {{ $p.Value = $max }} catch {{}}
            }}
        }}
    }} catch {{}}
}}

function Transfer-WiaImage($scanItem) {{
    try {{
        return $scanItem.Transfer()
    }} catch {{
        return $scanItem.Transfer("{{B96B3CAB-0728-11D3-9D7B-0000F81EF32E}}")
    }}
}}

$dm = New-Object -ComObject WIA.DeviceManager
$devInfo = $null
foreach ($info in $dm.DeviceInfos) {{
    if ($info.Type -eq 1) {{
        if ([string]::IsNullOrEmpty($targetId) -or $info.DeviceID -eq $targetId) {{
            $devInfo = $info
            break
        }}
    }}
}}
if ($null -eq $devInfo) {{ throw "No WIA scanner detected. Make sure your scanner is powered on and connected." }}

$device = $devInfo.Connect()

# Select the matching WIA 2.0 child item (Feeder vs Flatbed) if the driver exposes separate items
$item = $null
for ($i = 1; $i -le $device.Items.Count; $i++) {{
    $cand = $device.Items.Item($i)
    $iname = ""
    try {{ $iname = [string]$cand.Properties("4098").Value }} catch {{}}
    if ($useFeeder -and $iname -match "Feeder|ADF|Auto") {{
        $item = $cand
        break
    }}
    if (-not $useFeeder -and $iname -match "Flatbed|Platen") {{
        $item = $cand
        break
    }}
}}
if ($null -eq $item) {{
    $item = $device.Items.Item(1)
    # WIA 1.0 single-item driver: set Document Handling Select on device (1=Feeder, 2=Flatbed)
    if ($useFeeder) {{
        Set-WiaProp $device.Properties "3088" 1 | Out-Null
    }} else {{
        Set-WiaProp $device.Properties "3088" 2 | Out-Null
    }}
}}

# Set DPI first, then read back actual snapped DPI before setting full 8.5" x 11" pixel extent
Set-WiaProp $item.Properties "6147" $dpi | Out-Null
Set-WiaProp $item.Properties "6148" $dpi | Out-Null

$actualDpiX = $dpi
$actualDpiY = $dpi
try {{ $actualDpiX = [int]$item.Properties("6147").Value }} catch {{}}
try {{ $actualDpiY = [int]$item.Properties("6148").Value }} catch {{}}
if ($actualDpiX -le 0) {{ $actualDpiX = $dpi }}
if ($actualDpiY -le 0) {{ $actualDpiY = $dpi }}

# Full US Letter (8.5" x 11") starting at (0, 0)
Set-WiaProp $item.Properties "6149" 0 | Out-Null
Set-WiaProp $item.Properties "6150" 0 | Out-Null
$fullWidthPx = [int][Math]::Round(8.5 * $actualDpiX)
$fullHeightPx = [int][Math]::Round(11.0 * $actualDpiY)
Set-WiaFullExtent $item.Properties "6151" $fullWidthPx
Set-WiaFullExtent $item.Properties "6152" $fullHeightPx

$pageIdx = 0
if ($useFeeder) {{
    while ($true) {{
        try {{
            $img = Transfer-WiaImage $item
            if ($null -eq $img) {{ break }}
            $pageIdx++
            $ext = $img.FileExtension
            if ([string]::IsNullOrEmpty($ext)) {{ $ext = "bmp" }}
            $dest = Join-Path $outDir ("page_{{0:D4}}.$ext" -f $pageIdx)
            $img.SaveFile($dest)
        }} catch {{
            if ($pageIdx -eq 0) {{ throw $_ }}
            break
        }}
    }}
}} else {{
    try {{
        $img = Transfer-WiaImage $item
        if ($null -ne $img) {{
            $pageIdx = 1
            $ext = $img.FileExtension
            if ([string]::IsNullOrEmpty($ext)) {{ $ext = "bmp" }}
            $dest = Join-Path $outDir "page_0001.$ext"
            $img.SaveFile($dest)
        }}
    }} catch {{
        # Fallback to native WIA dialog if direct flatbed transfer is unsupported by this driver
        $dlg = New-Object -ComObject WIA.CommonDialog
        $img = $dlg.ShowAcquireImage(1, 0, 0, "{{B96B3CAF-0728-11D3-9D7B-0000F81EF32E}}", $false, $true, $false)
        if ($null -ne $img) {{
            $pageIdx = 1
            $ext = $img.FileExtension
            if ([string]::IsNullOrEmpty($ext)) {{ $ext = "png" }}
            $dest = Join-Path $outDir "page_0001.$ext"
            $img.SaveFile($dest)
        }}
    }}
}}
Write-Output $pageIdx
"#,
        out_dir = temp_dir_str,
        dev_id = dev_id_escaped,
        dpi = clamped_dpi,
        use_feeder = feeder_flag
    );

    let run_res = run_powershell(&script);
    let mut pages = Vec::new();

    if run_res.is_ok() {
        let mut entries: Vec<PathBuf> = fs::read_dir(&temp_dir)
            .map_err(|e| format!("Failed reading scanned pages: {}", e))?
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_file())
            .collect();
        entries.sort();

        for path in entries {
            let bytes = fs::read(&path)
                .map_err(|e| format!("Failed reading scanned image: {}", e))?;
            // Ensure valid PNG (some WIA drivers ignore Convert filter and output BMP)
            let png_bytes = ensure_png_bytes(&bytes)?;
            pages.push(png_bytes);
        }
    }

    let _ = fs::remove_dir_all(&temp_dir);

    match run_res {
        Ok(_) => Ok(pages),
        Err(err) => {
            if err.contains("0x80210006") || err.contains("cancelled") || err.contains("canceled") {
                Ok(Vec::new())
            } else {
                Err(format!("Scanner error: {}", err))
            }
        }
    }
}

/// Ensures raw image bytes (BMP, JPG, PNG, TIF) are encoded as PNG bytes.
pub fn ensure_png_bytes(raw: &[u8]) -> Result<Vec<u8>, String> {
    // Fast path: already PNG
    if raw.len() > 8 && &raw[0..8] == b"\x89PNG\r\n\x1a\n" {
        return Ok(raw.to_vec());
    }
    let img = image::load_from_memory(raw)
        .map_err(|e| format!("Unsupported or corrupted image file: {}", e))?;
    let mut out = Cursor::new(Vec::new());
    img.write_to(&mut out, ImageFormat::Png)
        .map_err(|e| format!("Failed encoding image to PNG: {}", e))?;
    Ok(out.into_inner())
}

/// Converts an image file (`BMP`, `JPG`, `PNG`, or single/multi-page `TIF`) into one or more PNG byte arrays.
pub fn convert_image_file_to_pngs(path: &Path) -> Result<Vec<Vec<u8>>, String> {
    if !path.exists() {
        return Err(format!("Image file not found: {}", path.display()));
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    // Multi-page TIFF support via Windows System.Drawing
    if ext == "tif" || ext == "tiff" {
        if let Ok(frames) = split_tiff_frames_windows(path) {
            if !frames.is_empty() {
                return Ok(frames);
            }
        }
    }

    let raw = fs::read(path).map_err(|e| format!("Failed reading image: {}", e))?;
    Ok(vec![ensure_png_bytes(&raw)?])
}

fn split_tiff_frames_windows(path: &Path) -> Result<Vec<Vec<u8>>, String> {
    let temp_dir = make_temp_dir("credtrack_tif")?;
    let src_escaped = path.to_string_lossy().replace('\'', "''");
    let out_escaped = temp_dir.to_string_lossy().replace('\'', "''");

    let script = format!(
        r#"
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$img = [System.Drawing.Image]::FromFile('{src}')
try {{
    $dim = [System.Drawing.Imaging.FrameDimension]::Page
    $count = $img.GetFrameCount($dim)
    for ($i = 0; $i -lt $count; $i++) {{
        $img.SelectActiveFrame($dim, $i) | Out-Null
        $dest = Join-Path '{out}' ("frame_{{0:D4}}.png" -f ($i + 1))
        $img.Save($dest, [System.Drawing.Imaging.ImageFormat]::Png)
    }}
    Write-Output $count
}} finally {{
    $img.Dispose()
}}
"#,
        src = src_escaped,
        out = out_escaped
    );

    let res = run_powershell(&script);
    let mut frames = Vec::new();
    if res.is_ok() {
        let mut entries: Vec<PathBuf> = fs::read_dir(&temp_dir)
            .map_err(|e| e.to_string())?
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_file())
            .collect();
        entries.sort();
        for p in entries {
            if let Ok(b) = fs::read(&p) {
                frames.push(b);
            }
        }
    }
    let _ = fs::remove_dir_all(&temp_dir);
    res?;
    Ok(frames)
}

/// Runs local offline Windows 10/11 OCR (`Windows.Media.Ocr.OcrEngine`) on a single page image.
/// Used ONLY for TSCA pages 1–7 & 13–20 so credentials and pages 8–12 have zero OCR overhead.
pub fn ocr_image_bytes_windows(image_bytes: &[u8]) -> Result<OcrPageResult, String> {
    let png_bytes = ensure_png_bytes(image_bytes)?;
    let temp_dir = make_temp_dir("credtrack_ocr")?;
    let img_path = temp_dir.join("page.png");
    fs::write(&img_path, &png_bytes)
        .map_err(|e| format!("Failed writing temp OCR image: {}", e))?;

    let path_escaped = img_path.to_string_lossy().replace('\'', "''");
    let script = format!(
        r#"
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType=WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime]

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {{
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
}})[0]

function Await($WinRtTask, $ResultType) {{
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
}}

$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync('{img_path}')) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) {{
    $lang = New-Object Windows.Globalization.Language("en-US")
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
}}
if ($null -eq $engine) {{ throw "Windows OCR engine is not available on this system." }}

$ocrResult = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
$words = @()
foreach ($line in $ocrResult.Lines) {{
    foreach ($w in $line.Words) {{
        $r = $w.BoundingRect
        $words += [PSCustomObject]@{{
            text = $w.Text
            x = [double]$r.X
            y = [double]$r.Y
            width = [double]$r.Width
            height = [double]$r.Height
        }}
    }}
}}
$payload = [PSCustomObject]@{{
    image_width = [double]$bitmap.PixelWidth
    image_height = [double]$bitmap.PixelHeight
    words = $words
}}
$payload | ConvertTo-Json -Depth 4 -Compress
"#,
        img_path = path_escaped
    );

    let res = run_powershell(&script);
    let _ = fs::remove_dir_all(&temp_dir);

    let raw = res?;
    let val: serde_json::Value =
        serde_json::from_str(&raw).map_err(|e| format!("Failed parsing OCR output: {}", e))?;

    let image_width = val.get("image_width").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let image_height = val.get("image_height").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let mut words = Vec::new();

    if let Some(w_val) = val.get("words") {
        let items: Vec<&serde_json::Value> = match w_val {
            serde_json::Value::Array(arr) => arr.iter().collect(),
            serde_json::Value::Object(_) => vec![w_val],
            _ => Vec::new(),
        };
        for item in items {
            let text = item.get("text").and_then(|v| v.as_str()).unwrap_or("").to_string();
            if text.is_empty() {
                continue;
            }
            words.push(OcrWordBox {
                text,
                x: item.get("x").and_then(|v| v.as_f64()).unwrap_or(0.0),
                y: item.get("y").and_then(|v| v.as_f64()).unwrap_or(0.0),
                width: item.get("width").and_then(|v| v.as_f64()).unwrap_or(0.0),
                height: item.get("height").and_then(|v| v.as_f64()).unwrap_or(0.0),
            });
        }
    }

    Ok(OcrPageResult {
        image_width,
        image_height,
        words,
    })
}
