@echo off
rem Starts TabWatch without a console window. TABWATCH_AUTORESTORE=1 -> restores tabs without asking.
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
