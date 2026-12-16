# Opens a .docx read-only in Microsoft Word via COM (hidden), prints page count and text, then
# closes it and quits Word. Any WINWORD process started during the run is killed at the end, so
# Word is never left running. Used by server/test/docx-word.test.ts (Windows + Word only).
param([string]$Path)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$before = @(Get-Process WINWORD -ErrorAction SilentlyContinue | ForEach-Object Id)
$word = $null; $doc = $null
try {
  $word = New-Object -ComObject Word.Application
  $word.Visible = $false
  $word.DisplayAlerts = 0
  # Open(FileName, ConfirmConversions, ReadOnly, AddToRecentFiles)
  $doc = $word.Documents.Open($Path, $false, $true, $false)
  "PAGES=$($doc.ComputeStatistics(2))"
  "TEXT=" + $doc.Content.Text.Replace("`r", "`n")
} finally {
  if ($doc) { try { $doc.Close([ref]0) } catch {}; [void][Runtime.InteropServices.Marshal]::ReleaseComObject($doc) }
  if ($word) { try { $word.Quit() } catch {}; [void][Runtime.InteropServices.Marshal]::ReleaseComObject($word) }
  [GC]::Collect(); [GC]::WaitForPendingFinalizers()
  Start-Sleep -Milliseconds 1500
  Get-Process WINWORD -ErrorAction SilentlyContinue | Where-Object { $before -notcontains $_.Id } | Stop-Process -Force
}
