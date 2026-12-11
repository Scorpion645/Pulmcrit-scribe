#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
echo "Compiling lightweight macOS PulmCrit Scribe Menu Bar & Hotkey Helper..."
swiftc pulmcrit_mac_helper.swift -framework Cocoa -framework Carbon -O -o PulmCritHelper
echo "Built ./PulmCritHelper successfully."
echo "Run with: ./PulmCritHelper"
echo "Note: Grant Accessibility permission in System Settings > Privacy & Security > Accessibility to allow Cmd+V auto-paste into Epic/Cerner."
