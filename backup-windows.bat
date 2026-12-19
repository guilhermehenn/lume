@echo off
setlocal
title Lume - backup
cd /d "%~dp0"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\backup-windows.ps1" %*
set "EXITCODE=%ERRORLEVEL%"
rem Mantem a janela aberta para dar tempo de ler o resumo (menos com -Sim, como no Agendador de
rem Tarefas, e na automacao, com CI definido).
echo %* | findstr /i /c:"-sim" >nul && goto fim
if not defined CI pause
:fim
exit /b %EXITCODE%
