#!/bin/sh
# Đóng gói Sổ Hải Sản thành file cài đặt Windows: desktop/dist/Cai-dat-So-Hai-San-<phiên bản>.exe
# Cần: Node 20+, makensis (Ubuntu: apt install nsis; Windows: cài NSIS). Chạy: cd desktop && npm ci && sh dong-goi.sh
set -e
cd "$(dirname "$0")"
VERSION=$(node -p "require('./package.json').version")
(cd ../web && npm ci && npm run build:offline)
rm -rf dist
npx electron-builder --win --x64
makensis -V2 -DVERSION="$VERSION" cai-dat.nsi
ls -la dist/*.exe
