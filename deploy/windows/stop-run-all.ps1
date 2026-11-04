# Polder - clean shutdown of `tools\run-all.py` before a restart or shutdown (for example Windows Update).
#
# Sends a real Ctrl+C to the console of run-all.py. run-all passes it on to the services and then
# waits `--shutdown-grace` seconds (default 20) for them to finish. This script waits until run-all
# has exited (at most -TimeoutSeconds) and only then lets Windows continue.
#
# Meant as a Windows SHUTDOWN script or for maintenance (see deploy\windows\install-run-all-task.ps1
# and docs\operations\run-all.md); to try it by hand:
#   powershell -ExecutionPolicy Bypass -File deploy\windows\stop-run-all.ps1
# Note: Stop-ScheduledTask is NOT a clean shutdown - it is a hard kill.

param(
    [int]$TimeoutSeconds = 90,
    # ProgramData, not LOCALAPPDATA: as a shutdown script this may run as SYSTEM.
    [string]$LogFile = (Join-Path $env:ProgramData 'Polder\logs\stop-run-all.log'),
    # Helper task that runs this script inside the session of run-all (see below).
    [string]$StopTaskName = 'Polder-RunAll-Stop',
    # Send Ctrl+C from this process; used by the helper task. Without it the script picks itself.
    [switch]$Direct
)

$ErrorActionPreference = 'Stop'

$logDir = Split-Path $LogFile
if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
function Log([string]$msg) { Add-Content -Path $LogFile -Value ("{0:s} {1}" -f (Get-Date), $msg) }

Add-Type -Namespace Win32 -Name Console -MemberDefinition @'
[DllImport("kernel32.dll", SetLastError = true)] public static extern bool FreeConsole();
[DllImport("kernel32.dll", SetLastError = true)] public static extern bool AttachConsole(uint pid);
[DllImport("kernel32.dll", SetLastError = true)] public static extern bool SetConsoleCtrlHandler(IntPtr handler, bool add);
[DllImport("kernel32.dll", SetLastError = true)] public static extern bool GenerateConsoleCtrlEvent(uint ctrlEvent, uint processGroupId);
'@

# Match the real python process of run-all, not this script or the cmd.exe wrapper.
$procs = @(Get-CimInstance Win32_Process -Filter "Name = 'python.exe'" |
    Where-Object { $_.CommandLine -match 'tools[\\/]run-all\.py' })

if ($procs.Count -eq 0) { Log 'run-all is not running; nothing to do.'; exit 0 }

# AttachConsole only works inside the same session as the target. run-all runs from a
# scheduled task (session 0); an interactive shell is session 1+ and gets "access denied".
# In that case start the helper task, which runs this script as the same user in session 0.
$mySession = (Get-Process -Id $PID).SessionId
$remote    = -not $Direct -and ($procs | Where-Object { $_.SessionId -ne $mySession })

if ($remote) {
    if (-not (Get-ScheduledTask -TaskName $StopTaskName -ErrorAction SilentlyContinue)) {
        Log "run-all runs in another session and task '$StopTaskName' does not exist; run install-run-all-task.ps1 -OnlyStopTask."
        exit 1
    }
    Log "Other session (run-all: $($procs[0].SessionId), this script: $mySession) - starting task $StopTaskName"
    Start-ScheduledTask -TaskName $StopTaskName
} else {
    $sent = 0
    foreach ($p in $procs) {
        Log "Ctrl+C to run-all (pid $($p.ProcessId))"
        [void][Win32.Console]::FreeConsole()
        if (-not [Win32.Console]::AttachConsole([uint32]$p.ProcessId)) {
            Log "AttachConsole failed (win32 error $([Runtime.InteropServices.Marshal]::GetLastWin32Error()))"
            continue
        }
        # Ignore the event in this process; only run-all and its children should react.
        [void][Win32.Console]::SetConsoleCtrlHandler([IntPtr]::Zero, $true)
        [void][Win32.Console]::GenerateConsoleCtrlEvent(0, 0)   # CTRL_C_EVENT
        [void][Win32.Console]::FreeConsole()
        $sent++
    }
    if ($sent -eq 0) {
        # Not in a helper-task run: fall back on the helper task (for example when running as SYSTEM).
        if (-not $Direct -and (Get-ScheduledTask -TaskName $StopTaskName -ErrorAction SilentlyContinue)) {
            Log "Direct Ctrl+C failed; falling back on task $StopTaskName"
            Start-ScheduledTask -TaskName $StopTaskName
        } else {
            Log 'Could not send Ctrl+C; giving up.'; exit 1
        }
    }
}

$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
foreach ($p in $procs) {
    $left = [Math]::Max(1, [int]($deadline - (Get-Date)).TotalSeconds)
    $proc = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue
    if ($proc -and -not $proc.WaitForExit($left * 1000)) {
        Log "run-all (pid $($p.ProcessId)) still running after ${TimeoutSeconds}s; Windows continues anyway."
    } else {
        Log "run-all (pid $($p.ProcessId)) exited cleanly."
    }
}
