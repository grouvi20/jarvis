; -------------------------------------------------------------------
; JARVIS — NSIS installer script (built directly with makensis on Linux,
; no Wine required).
; -------------------------------------------------------------------

Unicode true
SetCompressor /SOLID lzma

!define APP_NAME          "JARVIS"
!define APP_VERSION       "0.3.1"
!define APP_PUBLISHER     "fondbloom"
!define APP_EXE           "JARVIS.exe"
!define APP_REGKEY        "Software\${APP_NAME}"
!define APP_UNINSTKEY     "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_NAME}"
!define APP_SOURCE_DIR    "..\release\win-unpacked"
!define APP_OUT_FILE      "..\release\JARVIS-Setup-${APP_VERSION}.exe"

Name "${APP_NAME} ${APP_VERSION}"
OutFile "${APP_OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\${APP_NAME}"
InstallDirRegKey HKCU "${APP_REGKEY}" "InstallDir"
RequestExecutionLevel user
ShowInstDetails show
ShowUninstDetails show
BrandingText "${APP_NAME} ${APP_VERSION} by ${APP_PUBLISHER}"

!include "MUI2.nsh"
!include "LogicLib.nsh"

!define MUI_ABORTWARNING
!define MUI_ICON   "icon.ico"
!define MUI_UNICON "icon.ico"

; Pages
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Запустить JARVIS"
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

!insertmacro MUI_LANGUAGE "Russian"
!insertmacro MUI_LANGUAGE "English"

VIProductVersion "0.1.0.0"
VIAddVersionKey  /LANG=${LANG_ENGLISH} "ProductName"     "${APP_NAME}"
VIAddVersionKey  /LANG=${LANG_ENGLISH} "CompanyName"     "${APP_PUBLISHER}"
VIAddVersionKey  /LANG=${LANG_ENGLISH} "FileDescription" "${APP_NAME} voice AI assistant"
VIAddVersionKey  /LANG=${LANG_ENGLISH} "FileVersion"     "${APP_VERSION}"
VIAddVersionKey  /LANG=${LANG_ENGLISH} "ProductVersion"  "${APP_VERSION}"

Function .onInit
  ; Kill any running instance
  nsExec::ExecToLog 'taskkill /F /IM "${APP_EXE}"'
  ; If a previous version is installed, run its uninstaller silently
  ReadRegStr $0 HKCU "${APP_UNINSTKEY}" "UninstallString"
  ${If} $0 != ""
    ExecWait '$0 /S _?=$INSTDIR'
  ${EndIf}
FunctionEnd

Section "JARVIS" SecMain
  SectionIn RO
  SetOutPath "$INSTDIR"
  ; Copy the entire packaged Electron app
  File /r "${APP_SOURCE_DIR}\*.*"

  ; Shortcuts
  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortCut  "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk"    "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  CreateShortCut  "$SMPROGRAMS\${APP_NAME}\Uninstall.lnk"      "$INSTDIR\Uninstall.exe"
  CreateShortCut  "$DESKTOP\${APP_NAME}.lnk"                   "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0

  ; Registry — install info + uninstall registration
  WriteRegStr   HKCU "${APP_REGKEY}" "InstallDir" "$INSTDIR"
  WriteRegStr   HKCU "${APP_REGKEY}" "Version"    "${APP_VERSION}"

  WriteRegStr   HKCU "${APP_UNINSTKEY}" "DisplayName"     "${APP_NAME}"
  WriteRegStr   HKCU "${APP_UNINSTKEY}" "DisplayVersion"  "${APP_VERSION}"
  WriteRegStr   HKCU "${APP_UNINSTKEY}" "Publisher"       "${APP_PUBLISHER}"
  WriteRegStr   HKCU "${APP_UNINSTKEY}" "DisplayIcon"     "$INSTDIR\${APP_EXE}"
  WriteRegStr   HKCU "${APP_UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr   HKCU "${APP_UNINSTKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr   HKCU "${APP_UNINSTKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${APP_UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${APP_UNINSTKEY}" "NoRepair" 1

  WriteUninstaller "$INSTDIR\Uninstall.exe"
SectionEnd

Section "Uninstall"
  Delete   "$DESKTOP\${APP_NAME}.lnk"
  Delete   "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk"
  Delete   "$SMPROGRAMS\${APP_NAME}\Uninstall.lnk"
  RMDir    "$SMPROGRAMS\${APP_NAME}"

  RMDir /r "$INSTDIR"

  DeleteRegKey HKCU "${APP_REGKEY}"
  DeleteRegKey HKCU "${APP_UNINSTKEY}"
SectionEnd
