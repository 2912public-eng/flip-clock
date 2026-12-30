; SPLIT Flip Clock - Windows installer (NSIS 3 / MUI2).
; Builds the per-user setup EXE from the Rust desktop host release binary.
; Run from the repository root:
;   path\to\makensis.exe rust\desktop\installer.nsi
; Optional overrides: /DROOT=... /DOUT_FILE=...

Unicode True
!include "MUI2.nsh"
!include "FileFunc.nsh"

!define APP_NAME "SPLIT Flip Clock"
!define APP_VERSION "1.0.0"
!define APP_PUBLISHER "SPLIT"
!define APP_EXE "SPLIT Flip Clock.exe"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\com.split.flipclock"

!ifndef ROOT
  ; Relative to this script (rust\desktop), i.e. the repository root.
  !define ROOT "..\.."
!endif
!define SRC_EXE "${ROOT}\rust\target\release\split-desktop.exe"
!define ICON "${ROOT}\desktop\assets\icon.ico"
!ifndef OUT_FILE
  !define OUT_FILE "${ROOT}\SPLIT-Flip-Clock-Setup-1.0.0.exe"
!endif

Name "${APP_NAME}"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\SPLIT Flip Clock"
InstallDirRegKey HKCU "Software\SPLIT Flip Clock" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 32
BrandingText "${APP_NAME} ${APP_VERSION}"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Launch SPLIT Flip Clock"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "SPLIT Flip Clock" SecMain
  SectionIn RO
  SetOutPath "$INSTDIR"
  File "/oname=${APP_EXE}" "${SRC_EXE}"
  WriteUninstaller "$INSTDIR\uninstall.exe"

  CreateDirectory "$SMPROGRAMS\SPLIT Flip Clock"
  CreateShortcut "$SMPROGRAMS\SPLIT Flip Clock\SPLIT Flip Clock.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  CreateShortcut "$SMPROGRAMS\SPLIT Flip Clock\Uninstall SPLIT Flip Clock.lnk" "$INSTDIR\uninstall.exe"
  CreateShortcut "$DESKTOP\SPLIT Flip Clock.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0

  WriteRegStr HKCU "Software\SPLIT Flip Clock" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXE}"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" "$0"
SectionEnd

Section "Uninstall"
  Delete "$INSTDIR\${APP_EXE}"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"

  Delete "$DESKTOP\SPLIT Flip Clock.lnk"
  Delete "$SMPROGRAMS\SPLIT Flip Clock\SPLIT Flip Clock.lnk"
  Delete "$SMPROGRAMS\SPLIT Flip Clock\Uninstall SPLIT Flip Clock.lnk"
  RMDir "$SMPROGRAMS\SPLIT Flip Clock"

  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "Software\SPLIT Flip Clock"
SectionEnd
