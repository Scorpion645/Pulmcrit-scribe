<#
.SYNOPSIS
  PulmCrit Scribe — Windows Background Tray & Global Hotkey Helper.
  Runs silently in the system tray and enables system-wide shortcuts even while Epic/Cerner is focused:
    - Ctrl+Shift+D : Toggle background dictation/ambient interview recording
    - Ctrl+Shift+V : Fetch latest structured Consult Note & auto-paste into active EHR window
    - Ctrl+Shift+O : Fetch latest Multistep Orders & auto-paste into active EHR window
#>

param(
    [string]$ServerUrl = "http://127.0.0.1:3847"
)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$win32Code = @"
using System;
using System.Runtime.InteropServices;

public static class PulmCritWin32 {
    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool UnregisterHotKey(IntPtr hWnd, int id);
}
"@
Add-Type -TypeDefinition $win32Code -Language CSharp

# Modifier flags: MOD_CONTROL (0x0002) | MOD_SHIFT (0x0004) | MOD_NOREPEAT (0x4000)
$MOD_CTRL_SHIFT = 0x4006
$VK_D = 0x44
$VK_V = 0x56
$VK_O = 0x4F

$HOTKEY_DICTATE = 1001
$HOTKEY_PASTE_NOTE = 1002
$HOTKEY_PASTE_ORDERS = 1003

function Invoke-PulmCritAction {
    param([string]$Action)
    try {
        if ($Action -eq "toggle-dictation") {
            $body = '{"action":"toggle-dictation","source":"windows-tray"}'
            Invoke-RestMethod -Uri "$ServerUrl/api/hotkey/trigger" -Method Post -ContentType "application/json" -Body $body | Out-Null
            return
        }

        $mode = if ($Action -eq "paste-orders") { "orders" } else { "note" }
        $resp = Invoke-RestMethod -Uri "$ServerUrl/api/ehr/latest?mode=$mode" -Method Get
        if ($resp -and $resp.text) {
            [System.Windows.Forms.Clipboard]::SetText($resp.text)
            Start-Sleep -Milliseconds 120
            # Release Shift/Ctrl briefly and send Ctrl+V to active EHR window
            [System.Windows.Forms.SendKeys]::SendWait("^v")
        }
    } catch {
        # Keep helper alive silently if server is restarting
    }
}

# Hidden message-only window to receive WM_HOTKEY (0x0312)
Add-Type -TypeDefinition @"
using System;
using System.Windows.Forms;

public class HotkeyMessageWindow : NativeWindow {
    public event Action<int> HotkeyPressed;
    public HotkeyMessageWindow() {
        CreateHandle(new CreateParams());
    }
    protected override void WndProc(ref Message m) {
        if (m.Msg == 0x0312) {
            if (HotkeyPressed != null) HotkeyPressed(m.WParam.ToInt32());
        }
        base.WndProc(ref m);
    }
}
"@ -ReferencedAssemblies System.Windows.Forms

$msgWindow = New-Object HotkeyMessageWindow
$msgWindow.add_HotkeyPressed({
    param($id)
    if ($id -eq $HOTKEY_DICTATE) { Invoke-PulmCritAction -Action "toggle-dictation" }
    elseif ($id -eq $HOTKEY_PASTE_NOTE) { Invoke-PulmCritAction -Action "paste-note" }
    elseif ($id -eq $HOTKEY_PASTE_ORDERS) { Invoke-PulmCritAction -Action "paste-orders" }
})

$reg1 = [PulmCritWin32]::RegisterHotKey($msgWindow.Handle, $HOTKEY_DICTATE, $MOD_CTRL_SHIFT, $VK_D)
$reg2 = [PulmCritWin32]::RegisterHotKey($msgWindow.Handle, $HOTKEY_PASTE_NOTE, $MOD_CTRL_SHIFT, $VK_V)
$reg3 = [PulmCritWin32]::RegisterHotKey($msgWindow.Handle, $HOTKEY_PASTE_ORDERS, $MOD_CTRL_SHIFT, $VK_O)

$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Icon = [System.Drawing.SystemIcons]::Information
$tray.Text = "PulmCrit Scribe Hotkey Helper (Ctrl+Shift+D / V / O)"
$tray.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$itemToggle = $menu.Items.Add("Toggle Dictation (Ctrl+Shift+D)")
$itemToggle.Add_Click({ Invoke-PulmCritAction -Action "toggle-dictation" })

$itemPasteNote = $menu.Items.Add("Paste Consult Note to EHR (Ctrl+Shift+V)")
$itemPasteNote.Add_Click({ Invoke-PulmCritAction -Action "paste-note" })

$itemPasteOrders = $menu.Items.Add("Paste Orders to EHR (Ctrl+Shift+O)")
$itemPasteOrders.Add_Click({ Invoke-PulmCritAction -Action "paste-orders" })

$menu.Items.Add("-") | Out-Null
$itemExit = $menu.Items.Add("Exit PulmCrit Hotkey Helper")
$itemExit.Add_Click({
    [PulmCritWin32]::UnregisterHotKey($msgWindow.Handle, $HOTKEY_DICTATE) | Out-Null
    [PulmCritWin32]::UnregisterHotKey($msgWindow.Handle, $HOTKEY_PASTE_NOTE) | Out-Null
    [PulmCritWin32]::UnregisterHotKey($msgWindow.Handle, $HOTKEY_PASTE_ORDERS) | Out-Null
    $tray.Visible = $false
    $tray.Dispose()
    [System.Windows.Forms.Application]::Exit()
})

$tray.ContextMenuStrip = $menu
if ($reg1 -and $reg2 -and $reg3) {
    $tray.ShowBalloonTip(2500, "PulmCrit Scribe Active", "Global hotkeys ready: Ctrl+Shift+D (Record), Ctrl+Shift+V (EHR Paste), Ctrl+Shift+O (Orders).", [System.Windows.Forms.ToolTipIcon]::Info)
} else {
    $tray.ShowBalloonTip(3500, "PulmCrit Scribe", "One or more hotkeys already in use; use tray menu or PWA shortcuts.", [System.Windows.Forms.ToolTipIcon]::Warning)
}

[System.Windows.Forms.Application]::Run()
