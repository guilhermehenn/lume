@echo off
setlocal
title Lume - configurar o ambiente
cd /d "%~dp0"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\configurar-windows.ps1" %*
set "EXITCODE=%ERRORLEVEL%"
rem Mantem a janela aberta para dar tempo de ler o resumo (menos com -Sim e na automacao, com CI
rem definido).
echo %* | findstr /i /c:"-sim" >nul && goto fim
if not defined CI pause
:fim
exit /b %EXITCODE%
