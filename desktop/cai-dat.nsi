; File cài đặt Sổ Hải Sản cho Windows (tạo bằng makensis, chạy trong dong-goi.sh)
Unicode true
ManifestDPIAware true
SetCompressor /SOLID lzma
RequestExecutionLevel user

!ifndef VERSION
  !define VERSION "1.0.0"
!endif
!define APPNAME "Sổ Hải Sản"
!define EXE "SoHaiSan.exe"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\SoHaiSan"

Name "${APPNAME}"
OutFile "dist\Cai-dat-So-Hai-San-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\SoHaiSan"
BrandingText "${APPNAME} ${VERSION}"

!include "MUI2.nsh"
!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Mở ${APPNAME} ngay"
!define MUI_WELCOMEPAGE_TITLE "Cài đặt ${APPNAME}"
!define MUI_WELCOMEPAGE_TEXT "Phần mềm quản lý quán: bán hàng, nhập hàng, kho, công nợ, lời lỗ.$\r$\n$\r$\nChạy ngay trên máy, không cần mạng. Dữ liệu tự sao lưu mỗi ngày vào thư mục Documents\So Hai San - Sao luu.$\r$\n$\r$\nBấm Cài đặt để tiếp tục."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Vietnamese"

Section "Install"
  ; đóng app nếu đang mở (khi cài bản mới đè lên)
  nsExec::Exec 'taskkill /IM ${EXE} /F'
  Sleep 800
  SetOutPath "$INSTDIR"
  RMDir /r "$INSTDIR\resources"
  File /r "dist\win-unpacked\*.*"
  WriteUninstaller "$INSTDIR\Go-cai-dat.exe"
  CreateShortcut "$DESKTOP\${APPNAME}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\resources\app\icon.ico" 0
  CreateDirectory "$SMPROGRAMS\${APPNAME}"
  CreateShortcut "$SMPROGRAMS\${APPNAME}\${APPNAME}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\resources\app\icon.ico" 0
  CreateShortcut "$SMPROGRAMS\${APPNAME}\Gỡ cài đặt.lnk" "$INSTDIR\Go-cai-dat.exe"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "Tien"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Go-cai-dat.exe"'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  ; chỉ gỡ phần mềm, KHÔNG xóa dữ liệu (%APPDATA%\SoHaiSan) và file sao lưu
  nsExec::Exec 'taskkill /IM ${EXE} /F'
  Sleep 800
  Delete "$DESKTOP\${APPNAME}.lnk"
  RMDir /r "$SMPROGRAMS\${APPNAME}"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
SectionEnd
