"""Uses the app on a running emulator the way a customer does and saves pictures. Usage: try_app.py app.apk (pictures go to $SHOTS)"""
import re, sys, time

from phone import APP, adb, back, find, front, go, nodes, sh, shot, step, tap, wait_front, words

apk = sys.argv[1]
print(adb('install', '-r', apk).decode().strip())
print(sh('dumpsys webviewupdate | grep -i "current webview"', check=False).strip())
sh('settings put global hide_error_dialogs 1', check=False)
sh(f'am start -W -n {APP}/.MainActivity')
first = find(r'one update needed|^bag\b|^shop\b|^home$|shoes', 90)
if re.search('one update', words(first), re.I):
    shot('old-phone')
    find('update now', 5)
    find('open in browser', 5)
    step('the browser part is too old: the app explains it and offers the update')
    sys.exit(0)
time.sleep(5)
shot('1-home')
step('the shop opens')
go(r'^shop$', r'^all shoes$')
time.sleep(2)
shot('2-shop')
print('shop page:', [words(n)[:50] for n in nodes() if words(n)][:25])
go(r'· Pre-Loved', r'^select size|^size\b.*eur')
time.sleep(3)
shot('3-pair')
step('a pair opens')

chat = find(r'whatsapp', 60)
tap(chat)
name = wait_front(False)
time.sleep(4)
shot('5-whatsapp')
print('link:', re.findall(r'dat=(\S+)', sh('dumpsys activity activities'))[:3])
step(f'the WhatsApp link leaves the app ({name})')
back()
for _ in range(3):
    if front() == APP:
        break
    back()
if front() != APP:
    sh(f'am start -n {APP}/.MainActivity')
wait_front(True)
step('back in the app')
back()
find(r'· Pre-Loved')
shot('6-back')
assert front() == APP, front()
step('the back key goes to the page before')

sh('settings put system accelerometer_rotation 0; settings put system user_rotation 1')
time.sleep(4)
shot('7-turned')
assert front() == APP
sh('settings put system user_rotation 0')
time.sleep(2)

sh(f'am force-stop {APP}')
sh('svc wifi disable; svc data disable')
time.sleep(4)
sh(f'am start -W -n {APP}/.MainActivity')
retry = find('try again', 30)
shot('8-offline')
step('without internet it says so')
tap(find('try again', 5))
time.sleep(4)
find('try again', 10)
sh('svc wifi enable; svc data enable')
find(r'^shop$', 90)
time.sleep(3)
shot('9-online-again')
step('the shop opens by itself when the internet is back')
go(r'^videos$', r'^share')
time.sleep(4)
shot('10-videos')
tap(find(r'^share', 60))
time.sleep(4)
shot('11-share')
print('share menu:', front(), [words(n)[:50] for n in nodes() if words(n)][:12])
assert 'chooser' in sh('dumpsys activity activities').lower() or front() != APP, 'the share menu did not open'
back()
wait_front(True)
step('share opens the menu of the phone')
crash = sh('logcat -d -b crash', check=False)
assert APP not in crash, crash[-3000:]
step('no crash')
