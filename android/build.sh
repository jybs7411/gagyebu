#!/usr/bin/env bash
set -eo pipefail
cd "$(dirname "$0")"; unset JAVA_TOOL_OPTIONS; V=$(python3 -c "import json;print(json.load(open('../package.json'))['version'])"); IFS=. read -r A B C <<< "$V"; CODE=$((A*10000+B*100+C)); AJ=/usr/lib/android-sdk/platforms/android-23/android.jar; A2=${AAPT2:-$(python3 -c 'import aapt2,os;print(os.path.join(os.path.dirname(aapt2.__file__),"bin","Linux","aapt2"))')}; chmod +x "$A2"
rm -rf out; mkdir -p ../dist out/gen out/cls out/assets; cp -r ../www out/assets/www; cp bridge.js out/assets/www/lib/bridge.js
sed -i 's#<script src="lib/shim.js"></script>#<script src="lib/bridge.js"></script><script src="lib/shim.js"></script>#' out/assets/www/index.html
$A2 compile --dir res -o out/res.zip
$A2 link -I $AJ --manifest AndroidManifest.xml --java out/gen -A out/assets -o out/u.apk out/res.zip --min-sdk-version 26 --target-sdk-version 34 --version-code $CODE --version-name $V
javac -encoding UTF-8 -nowarn -source 8 -target 8 -bootclasspath $AJ:stubs.jar -d out/cls src/de/jukwang/gagyebu/*.java out/gen/de/jukwang/gagyebu/R.java 2> out/javac.log || { cat out/javac.log; exit 1; }
dalvik-exchange --dex --min-sdk-version=26 --output=out/classes.dex out/cls
(cd out && zip -q u.apk classes.dex); zipalign -f -p 4 out/u.apk out/a.apk
KS=${KEYSTORE:-../keystore.jks}; : "${KEYSTORE_PASS:?서명 키 비밀번호가 필요합니다}"
apksigner sign --ks "$KS" --ks-pass env:KEYSTORE_PASS --out ../dist/Gagyebu-$V.apk out/a.apk; apksigner verify -v --min-sdk-version 26 ../dist/Gagyebu-$V.apk | head -6 || true; ls -la ../dist/Gagyebu-$V.apk; $A2 dump badging ../dist/Gagyebu-$V.apk | head -8 || true
