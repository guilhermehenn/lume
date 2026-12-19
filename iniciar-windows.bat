@echo off
setlocal
title Lume
cd /d "%~dp0"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\iniciar-windows.ps1" %*
set "EXITCODE=%ERRORLEVEL%"
rem Num erro, mantem a janela aberta para dar tempo de ler (menos na automacao, com CI definido).
if not "%EXITCODE%"=="0" if not defined CI pause
exit /b %EXITCODE%
