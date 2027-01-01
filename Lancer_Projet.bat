@echo off
title SplitTrip - Lancement Local
cd /d "%~dp0"
echo ============================================
echo   SplitTrip - Group Expense & Debt Solver
echo ============================================
echo.
where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [ERREUR] Node.js est requis pour lancer le serveur local.
  pause
  exit /b 1
)
echo Ouverture de http://localhost:4174 ...
start "" http://localhost:4174
npm.cmd start
