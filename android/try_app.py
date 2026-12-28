"""Uses the app on a running emulator the way a customer does and saves pictures. Usage: try_app.py app.apk pictures/"""
import os, re, subprocess, sys, time
import xml.etree.ElementTree as ET

apk, out = sys.argv[1:3]
APP = 'com.revivepk.shop'
os.makedirs(out, exist_ok=True)


def adb(*args, check=True):
    r = subprocess.run(['adb', *args], capture_output=True, timeout=120)
    if check and r.returncode:
        raise SystemExit(f'adb {args}: {r.stderr.decode()} {r.stdout.decode()[:500]}')
    return r.stdout


def sh(cmd, check=True):
    return adb('shell', cmd, check=check).decode(errors='replace')


def shot(name):
    with open(f'{out}/{name}.png', 'wb') as f:
        f.write(adb('exec-out', 'screencap', '-p'))


def nodes():
    sh('rm -f /sdcard/ui.xml; uiautomator dump /sdcard/ui.xml', check=False)
    try:
        tree = ET.fromstring(adb('exec-out', 'cat', '/sdcard/ui.xml', check=False))
    except ET.ParseError:
        return []
    return [n.attrib for n in tree.iter('node')]


def words(n):
    return f"{n.get('text', '')} {n.get('content-desc', '')}".strip()


def find(pattern, seconds=45, app=APP):
    end = time.time() + seconds
    seen = []
    while time.time() < end:
        seen = nodes()
        for n in seen:
            if n.get('package') == app and re.search(pattern, words(n), re.I):
                return n
        time.sleep(1)
    shot('failed')
    print('on screen:', [words(n)[:60] for n in seen if words(n)][:60])
    print('in front:', front())
    print(sh('logcat -d -b crash', check=False)[-5000:])
    print(sh(f"logcat -d -b main,system | grep -iE '{APP}|webview|chromium|lowmemory' | tail -60", check=False)[-9000:])
    raise SystemExit(f'not found: {pattern}')


def tap(n):
    x1, y1, x2, y2 = map(int, re.findall(r'\d+', n['bounds']))
    sh(f'input tap {(x1 + x2) // 2} {(y1 + y2) // 2}')


def front():
    s = sh('dumpsys activity activities')
    m = re.search(r'(?:topResumedActivity|mResumedActivity|ResumedActivity)[:=].*?\s([\w.]+)/', s)
    return m.group(1) if m else '?'


def wait_front(wanted, seconds=20):
    end = time.time() + seconds
    while time.time() < end:
        if (front() == APP) == wanted:
            return front()
        time.sleep(1)
    shot('failed')
    raise SystemExit(f'in front: {front()}')


def back():
    sh('input keyevent 4')
    time.sleep(2)


def step(text):
    print('OK  ', text, flush=True)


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
tap(find(r'^shop$'))
time.sleep(4)
shot('2-shop')
print('shop page:', [words(n)[:50] for n in nodes() if words(n)][:25])
pair = find(r'· Pre-Loved')
tap(pair)
time.sleep(5)
shot('3-pair')
step('a pair opens')

chat = find(r'whatsapp', 15)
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
tap(find(r'^videos$', 15))
time.sleep(6)
shot('10-videos')
tap(find(r'^share', 30))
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
