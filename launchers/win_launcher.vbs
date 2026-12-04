' Courtside Stat Desk for Windows: starts Courtside Stat Desk in the background (no black window) and opens it in its own window.
' Your game, UNO settings, logos and headshots are kept in Desktop\Courtside Stat Desk.
Option Explicit
Dim sh, fso, here, appDir, docs, oldData, data, port, url, i, lnk, places, p, userRoot, userApp, resFile, t
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
appDir = here & "\app"
docs = sh.SpecialFolders("MyDocuments")
oldData = docs & "\Courtside Stat Desk"   ' where versions before 1.17 kept it
data = sh.SpecialFolders("Desktop") & "\Courtside Stat Desk"
port = 8788
url = "http://localhost:" & port & "/"

If sh.Run("cmd /c where node >nul 2>nul", 0, True) <> 0 Then
  If MsgBox("Courtside Stat Desk needs Node.js (free) to run." & vbCrLf & vbCrLf & "Download the LTS version from nodejs.org, install it, then open Courtside Stat Desk again." & vbCrLf & vbCrLf & "Open nodejs.org now?", vbYesNo + vbExclamation, "Courtside Stat Desk") = vbYes Then sh.Run "https://nodejs.org/en/download"
  WScript.Quit
End If

' First run: put Courtside Stat Desk on the Desktop and in the Start menu
places = Array(sh.SpecialFolders("Desktop"), sh.SpecialFolders("Programs"))
For Each p In places
  If Not fso.FileExists(p & "\Courtside Stat Desk.lnk") Then
    Set lnk = sh.CreateShortcut(p & "\Courtside Stat Desk.lnk")
    lnk.TargetPath = sh.ExpandEnvironmentStrings("%WINDIR%") & "\System32\wscript.exe"
    lnk.Arguments = """" & WScript.ScriptFullName & """"
    lnk.WorkingDirectory = here
    lnk.IconLocation = here & "\app\CourtsideStatDesk.ico"
    lnk.Description = "Courtside Stat Desk basketball stats"
    lnk.Save
  End If
Next

Function Running()
  Dim h
  On Error Resume Next
  Set h = CreateObject("MSXML2.ServerXMLHTTP")
  h.setTimeouts 1000, 1000, 1000, 1000
  h.open "GET", url & "api/state?t=" & Timer, False
  h.send
  Running = (Err.Number = 0 And h.status = 200)
  On Error GoTo 0
End Function

If Not Running() Then
  ' One time: move the folder from Documents to the Desktop (only when the Desktop has none yet)
  If fso.FolderExists(oldData) And Not fso.FolderExists(data) And Not fso.FileExists(data) Then
    On Error Resume Next
    fso.MoveFolder oldData, data
    If Err.Number <> 0 Then
      Err.Clear
      If fso.FolderExists(data) Then fso.DeleteFolder data, True
      fso.CopyFolder oldData, data, False
      If Err.Number = 0 Then
        fso.MoveFolder oldData, oldData & " (moved to Desktop)"
      Else
        Err.Clear
        If fso.FolderExists(data) Then fso.DeleteFolder data, True
        data = oldData   ' could not copy it: keep using Documents this time
      End If
    End If
    On Error GoTo 0
  End If
  If Not fso.FolderExists(data) Then fso.CreateFolder data
  ' check GitHub for a newer Courtside Stat Desk (a few seconds at most; skipped when offline)
  userRoot = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Courtside Stat Desk"
  If Not fso.FolderExists(userRoot) Then fso.CreateFolder userRoot
  userApp = userRoot & "\app"
  resFile = userRoot & "\current.txt"
  If fso.FileExists(resFile) Then fso.DeleteFile resFile
  sh.Run "cmd /c node """ & appDir & "\update.js"" """ & appDir & """ """ & userApp & """ """ & resFile & """ 2>> """ & data & "\courtside.log""", 0, True
  If fso.FileExists(resFile) Then
    t = Trim(fso.OpenTextFile(resFile).ReadAll)
    If fso.FileExists(t & "\server.js") Then appDir = t
  End If
  sh.CurrentDirectory = appDir
  sh.Environment("Process")("COURTSIDE_DATA") = data
  sh.Environment("Process")("PORT") = CStr(port)
  sh.Run "cmd /c node server.js >> """ & data & "\courtside.log"" 2>&1", 0, False
  For i = 1 To 60
    WScript.Sleep 250
    If Running() Then Exit For
  Next
  If Not Running() Then
    MsgBox "Courtside Stat Desk could not start. The details are in Desktop\Courtside Stat Desk\courtside.log.", vbCritical, "Courtside Stat Desk"
    WScript.Quit
  End If
End If

' Its own window (Microsoft Edge app mode), or the default browser
If sh.Run("cmd /c start """" msedge --app=" & url & " --window-size=1440,900", 0, False) <> 0 Then sh.Run url
