# Shows what Windows' own media controls say about the running app, and can press a key there.
# Usage: media_keys.ps1 [-Song "title"] [-Press toggle|next|prev]
# -Song picks the app that has this song on, so a second open Armori is left alone.
param([string]$Song = "", [ValidateSet("", "toggle", "next", "prev")][string]$Press = "")

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Wait-Result($operation, $type) {
    $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
    if (-not $task.Wait(5000)) { throw "Windows did not answer" }
    $task.Result
}

$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$songType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
$manager = Wait-Result ($managerType::RequestAsync()) $managerType
$session = $manager.GetSessions() | Where-Object {
    $_.SourceAppUserModelId -match "armori" -and (-not $Song -or (Wait-Result ($_.TryGetMediaPropertiesAsync()) $songType).Title -eq $Song)
} | Select-Object -First 1
if (-not $session) {
    "not found; Windows lists: " + (($manager.GetSessions() | ForEach-Object SourceAppUserModelId) -join ", ")
    exit 1
}
switch ($Press) {
    "toggle" { $null = Wait-Result ($session.TryTogglePlayPauseAsync()) ([bool]) }
    "next" { $null = Wait-Result ($session.TrySkipNextAsync()) ([bool]) }
    "prev" { $null = Wait-Result ($session.TrySkipPreviousAsync()) ([bool]) }
}
if ($Press) { Start-Sleep -Milliseconds 1500 }
$now = Wait-Result ($session.TryGetMediaPropertiesAsync()) $songType
"{0} | {1} | {2} | cover: {3}" -f $session.GetPlaybackInfo().PlaybackStatus, $now.Title, $now.Artist, ($null -ne $now.Thumbnail)
