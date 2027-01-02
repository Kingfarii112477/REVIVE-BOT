"""Tries what needs the phone itself: choosing a photo, the camera, and the message about a saved pair.
Uses the trial build with the shop of trial_server.mjs. Usage: try_new.py trial.apk photo.jpg (pictures go to $SHOTS)"""
import json, re, sys, time, urllib.request

from phone import APP, adb, find, front, go, nodes, sh, shot, step, tap, wait_front, words

apk, photo = sys.argv[1:3]
SERVER = 'http://localhost:8080'
JOB = f'cmd jobscheduler run -f {APP} 1'


def ask(path):
    with urllib.request.urlopen(SERVER + path) as r:
        return json.load(r)


def until_back(name, patterns, seconds=70):
    """Goes through the screens of another app: taps the first pattern that is on the screen until the shop is in front again."""
    end = time.time() + seconds
    n = 0
    while time.time() < end:
        if front() == APP:
            return
        on = nodes()
        hit = next((x for p in patterns for x in on if x.get('package') != APP and re.search(p, words(x), re.I)), None)
        if hit:
            print(f'  {name}: {words(hit)[:60]}')
            tap(hit)
        elif name == 'camera' and n % 3 == 2:
            sh('input keyevent 27')  # the moving picture of the camera sometimes hides its buttons from the test
        n += 1
        time.sleep(2)
    shot(f'failed-{name}')
    print('on screen:', front(), [words(x)[:60] for x in nodes() if words(x)][:40])
    raise SystemExit(f'{name}: did not come back')


# The shared storage of a phone that has just started is not there yet for a moment.
for n in range(30):
    sh('mkdir -p /sdcard/Pictures', check=False)
    adb('push', photo, '/sdcard/Pictures/shoe.jpg', check=False)
    if 'shoe.jpg' in sh('ls /sdcard/Pictures', check=False):
        break
    time.sleep(3)
else:
    raise SystemExit('the phone has no storage for the picture')
sh('am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Pictures/shoe.jpg', check=False)
sh('content call --uri content://media --method scan_volume --arg external_primary', check=False)
adb('uninstall', APP, check=False)
print(adb('install', apk).decode().strip())
sh('logcat -c', check=False)
sh(f'am start -W -n {APP}/.MainActivity')
go(r'^discover$', r'^search with a photo', 90)
go(r'^search with a photo', r'^choose a picture$')
tap(find(r'^choose a picture$', 20))
time.sleep(4)
shot('20-pictures')
until_back('pictures', [r'^done$|^add\b|^select$', r'shoe\.jpg', r'photo taken|media taken', r'^(just once|photos|files)$'])
find(r'^find similar$', 20)
shot('21-chosen')
step('a picture of the phone arrives in the shop')
tap(find(r'^find similar$', 5))
find(r'nothing really close|closest in shape', 60)
shot('22-found')
step('the photo is compared on the phone')

sh(f'am force-stop {APP}')
sh(f'am start -W -n {APP}/.MainActivity')
go(r'^discover$', r'^search with a photo')
go(r'^search with a photo', r'^take a photo$')
tap(find(r'^take a photo$', 20))
wait_front(False)
time.sleep(4)
shot('23-camera')
until_back('camera', [r'^done$|^ok$|^use photo$', r'while using the app|only this time|^allow$', r'^(next|no thanks|got it|skip|deny)$', r'shutter|take photo|capture'])
find(r'^find similar$', 20)
shot('24-photo')
step('a photo from the camera arrives in the shop')

sh(f'am force-stop {APP}')
sh(f'am start -W -n {APP}/.MainActivity')
go(r'^shop$', r'^all shoes$')
tap(find(r'^save trial runner', 20))
time.sleep(1)
button = go(r'^saved pairs', r'^turn on$')
tap(button)
time.sleep(2)
shot('25-permission')
sdk = int(sh('getprop ro.build.version.sdk'))
if sdk >= 33:
    tap(find(r'^allow$', 20, app=None))
time.sleep(1)
find(r'^on$', 15)
shot('26-on')
step('messages are switched on')

jobs = sh(f'dumpsys jobscheduler | grep -A30 "{APP}/.NewsJob"')
assert 'PERIODIC' in jobs, jobs[:600]
print(sh(JOB))
time.sleep(6)
assert ask('/__asked')['wish'] == {'T-1': 9000}, ask('/__asked')
sh('cmd statusbar expand-notifications')
time.sleep(3)
assert not [n for n in nodes() if 'is cheaper now' in words(n)], 'a message although nothing changed'
sh('cmd statusbar collapse')
step('nothing changed, so no message')

ask('/__lower')
sh('input keyevent 3')
print(sh(JOB))
time.sleep(6)
sh('cmd statusbar expand-notifications')
note = find(r'trial runner is cheaper now', 20, app=None)
find(r'PKR 8,000 instead of PKR 9,000', 5, app=None)
shot('27-message')
step('the message comes with the two real prices')
tap(note)
wait_front(True)
find(r'^saved$|is cheaper now', 30)
time.sleep(2)
shot('28-opened')
step('a tap opens the saved pairs')

ask('/__lower')
sh('input keyevent 3')
print(sh(JOB))
time.sleep(6)
sh('cmd statusbar expand-notifications')
time.sleep(3)
assert not [n for n in nodes() if 'is cheaper now' in words(n)], 'two messages on one day'
sh('cmd statusbar collapse')
step('no second message on the same day')
crash = sh('logcat -d -b crash', check=False)
assert APP not in crash, crash[-3000:]
step('no crash')
