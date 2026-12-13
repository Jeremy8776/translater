#!/bin/bash
# One Listen session on the phone's test recording, for endurance and contention runs.
# Usage (Git Bash, from the app folder): [OFF=1 | FRONT=1] bash scripts/endurance-run.sh NAME SECONDS
#   default: the app is sent to the background with the screen kept on over USB.
#   OFF=1: the screen is turned off 5 s after listening starts. A PIN-locked phone must be unlocked
#          by hand at the end, and the script waits for that before it ends the conversation.
#   FRONT=1: the app stays in front.
# Before: Settings, Developer tools, Processing: Test recording, and a 16 kHz mono WAV pushed to
# test-input/input.wav (scripts/replay-recognition.py pushes one). Phone unlocked, Listen tab showing.
# Writes to .local/endurance: NAME.log (logcat), NAME.tail.log (the phone's own buffer at the end, in
# case the stream was cut), NAME.samples.tsv (every 30 s: thermal status, battery temperature,
# MemAvailable, app PSS, CPU frequencies, the app's cpuset, screen state) and NAME.end.png.
# Score with scripts/score-endurance.py. The End conversation tap is by coordinate for a 1440 px wide S24.
mkdir -p "$(dirname "$0")/../.local/endurance"
cd "$(dirname "$0")/../.local/endurance"
# labels: print label|cx|cy for every element with text or content-desc
labels() {
  MSYS_NO_PATHCONV=1 adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
  MSYS_NO_PATHCONV=1 adb shell cat /sdcard/ui.xml | python -c "
import re,sys
x=sys.stdin.buffer.read().decode('utf8','replace')
for m in re.finditer(r'<node[^>]*?>',x):
    n=m.group(0)
    t=re.search(r' text=\"([^\"]*)\"',n); d=re.search(r'content-desc=\"([^\"]*)\"',n); b=re.search(r'bounds=\"\[(\d+),(\d+)\]\[(\d+),(\d+)\]\"',n)
    l=(t and t.group(1)) or (d and d.group(1))
    if l and b:
        a=list(map(int,b.groups())); sys.stdout.buffer.write(('%s|%d|%d\n'%(l,(a[0]+a[2])//2,(a[1]+a[3])//2)).encode('utf8'))
"
}
tap() { # tap first element whose label equals $1
  line=$(labels | grep -m1 "^$1|") || return 1
  x=$(echo "$line" | cut -d'|' -f2); y=$(echo "$line" | cut -d'|' -f3)
  adb shell input tap $x $y
}
export MSYS_NO_PATHCONV=1
name=$1; seconds=$2
adb shell svc power stayon usb
adb shell am force-stop com.translater.app
adb logcat -c
adb logcat -v time -s 'TranslaterTiming:*' 'ReactNativeJS:*' 'TranslaterLlm:*' > "$name.log" &
logger=$!
adb shell monkey -p com.translater.app -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
for i in $(seq 1 40); do sleep 1; grep -q "llm model load" "$name.log" && break; done
sleep 8
grep -E "llm model load|loaded ahead|npu trial" "$name.log" | sed 's/^.*): //'
tap "Start conversation" || { echo "no start button"; kill $logger; exit 1; }
for i in $(seq 1 60); do sleep 1; grep -q "start to listening" "$name.log" && break; done
grep -E "start to listening" "$name.log" | sed 's/^.*): //' || { echo "never listened"; kill $logger; exit 1; }
began=$(date +%s)
sleep 5
if [ -n "$OFF" ]; then adb shell svc power stayon false; adb shell input keyevent KEYCODE_SLEEP; elif [ -z "$FRONT" ]; then adb shell input keyevent KEYCODE_HOME; fi
printf 'second\tthermal\tbattery_temp\tmem_available_kb\tpss_kb\tcpu_khz\tcpuset\twakefulness\n' > "$name.samples.tsv"
while [ $(( $(date +%s) - began )) -lt "$seconds" ]; do
  thermal=$(adb shell dumpsys thermalservice | grep -m1 "Thermal Status" | tr -dc '0-9')
  temp=$(adb shell dumpsys battery | grep -m1 "  temperature" | tr -dc '0-9')
  avail=$(adb shell cat /proc/meminfo | grep MemAvailable | tr -dc '0-9')
  pss=$(adb shell dumpsys meminfo com.translater.app | grep -m1 "TOTAL PSS" | awk '{print $3}')
  freq=$(adb shell 'cat /sys/devices/system/cpu/cpu*/cpufreq/scaling_cur_freq' | tr '\r\n' '  ')
  set=$(adb shell 'cat /proc/$(pidof com.translater.app)/cpuset' | tr -d '\r\n')
  wake=$(adb shell dumpsys power | grep -m1 "mWakefulness=" | tr -d ' \r\n')
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$(( $(date +%s) - began ))" "$thermal" "$temp" "$avail" "$pss" "$freq" "$set" "$wake" >> "$name.samples.tsv"
  sleep 27
done
adb logcat -d -v time -s 'TranslaterTiming:*' 'ReactNativeJS:*' > "$name.tail.log"
if [ -n "$OFF" ]; then
  echo "run time over: waiting for the phone to be unlocked"
  adb shell input keyevent KEYCODE_WAKEUP
  for i in $(seq 1 360); do adb shell dumpsys window | grep -q "isKeyguardShowing=false" && break; sleep 5; done
fi
adb shell monkey -p com.translater.app -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
sleep 20
adb exec-out screencap -p > "$name.end.png"
adb shell input tap 720 2805
sleep 5
kill $logger
grep -E "endurance end|conversation ended" "$name.log" | sed 's/^.*): //'
echo done
