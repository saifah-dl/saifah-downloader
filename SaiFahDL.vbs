' Start SaiFah DL without a console window.
'   SaiFahDL.vbs              -> start (if needed) and open the window
'   SaiFahDL.vbs /background  -> start quietly (used at Windows sign-in)
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = dir
openArg = " --open"
If WScript.Arguments.Count > 0 Then
  If LCase(WScript.Arguments(0)) = "/background" Then openArg = ""
End If
sh.Run "node """ & dir & "\src\server.js""" & openArg, 0, False
