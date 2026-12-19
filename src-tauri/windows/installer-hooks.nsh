; The BloodFlow Program — hooks for Tauri's NSIS installer (setup.exe).
; Included near the top of the installer script (see tauri.conf.json > bundle > windows >
; nsis > installerHooks), before the "Just me / Anyone who uses this computer" page is set up.

; Install mode page: "Anyone who uses this computer" installs into Program Files for every
; user (asks for administrator rights); "Only for me" installs into your own profile.
; Versions before 1.2.0 always installed only for the current user, so that stays the
; default: updates of those copies stay where they are.
!define MULTIUSER_INSTALLMODE_DEFAULT_CURRENTUSER

!macro NSIS_HOOK_POSTINSTALL
  ; With "Only for me" as the default, the installer looks for this value to recognise an
  ; installation for everyone when it updates or uninstalls BloodFlow later.
  ${If} $MultiUser.InstallMode == "AllUsers"
    WriteRegStr HKLM "${UNINSTKEY}" "CurrentUser" "AllUsers"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    ; File types BloodFlow registered for this user while it ran (src-tauri/src/filetypes.rs)
    !insertmacro BLOODFLOW_FORGET_TYPE "bgsi"
    !insertmacro BLOODFLOW_FORGET_TYPE "bgmm"
    !insertmacro BLOODFLOW_FORGET_TYPE "bmproj"
    DeleteRegKey HKCU "Software\Classes\BloodFlow.File"
    DeleteRegKey HKCU "Software\Classes\Applications\bloodflow.exe"
    ; Right-click entries BloodFlow added for modules (src-tauri/src/menus.rs lists their keys here)
    StrCpy $R8 0
    ${Do}
      EnumRegValue $R7 HKCU "Software\BloodFlow\Menus" $R8
      ${If} $R7 == ""
        ${ExitDo}
      ${EndIf}
      ReadRegStr $R6 HKCU "Software\BloodFlow\Menus" $R7
      ${If} $R6 != ""
        DeleteRegKey HKCU "Software\Classes\$R6"
      ${EndIf}
      IntOp $R8 $R8 + 1
    ${Loop}
    DeleteRegKey HKCU "Software\BloodFlow"
    DeleteRegValue HKCU "Software\RegisteredApplications" "BloodFlow"
    ; Tell Explorer that file associations changed (SHCNE_ASSOCCHANGED)
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ${EndIf}
!macroend

!macro BLOODFLOW_FORGET_TYPE EXT
  DeleteRegKey HKCU "Software\Classes\BloodFlow.${EXT}"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.${EXT}\ShellEx\{e357fccd-a995-4576-b01f-234630154e96}"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.${EXT}\ShellEx\{8895b1c6-b41f-4c1c-a562-0d564250836f}"
  ReadRegStr $R9 HKCU "Software\Classes\.${EXT}" ""
  ${If} $R9 == "BloodFlow.${EXT}"
    DeleteRegKey HKCU "Software\Classes\.${EXT}"
  ${EndIf}
!macroend
