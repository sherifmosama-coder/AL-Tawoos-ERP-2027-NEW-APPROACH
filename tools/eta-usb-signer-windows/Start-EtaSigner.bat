@echo off
title Al Tawoos ERP - ETA USB e-Token Signing Bridge
echo Starting local ETA USB e-Token Signing Bridge on http://127.0.0.1:18499 ...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0EtaUsbSigner.ps1"
pause
