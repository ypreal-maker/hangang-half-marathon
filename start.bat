@echo off
cd /d "%~dp0"
echo Starting Hangang Half Marathon Map on http://localhost:4173 ...
start "" http://localhost:4173
node server.mjs
