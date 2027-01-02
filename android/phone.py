"""What both tests use: taps, words on the screen and pictures of a running emulator."""
import os, re, subprocess, time
import xml.etree.ElementTree as ET

APP = 'com.revivepk.shop'
out = os.environ.get('SHOTS', 'shots')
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


def find(pattern, seconds=45, app=APP, must=True):
    end = time.time() + seconds
    seen = []
    empty = 0
    while time.time() < end:
        seen = nodes()
        # A slow emulator sometimes stops telling what is on the screen although the app shows it. Leaving the app and coming back helps.
        empty = empty + 1 if app == APP and not any(words(n) for n in seen) else 0
        if empty == 4 and front() == APP:
            print('  the emulator names nothing on the screen: leaving the app and coming back')
            sh('input keyevent 3')
            time.sleep(1)
            sh(f'am start -n {APP}/.MainActivity')
            time.sleep(2)
        # The home screen of a slow emulator says it "isn't responding" on top of our app. Only other apps: ours must never say so.
        stuck = next((words(n) for n in seen if "isn't responding" in words(n)), None)
        if stuck and 'REVIVE' not in stuck:
            wait = next((n for n in seen if words(n) == 'Wait'), None)
            if wait:
                print(f'  {stuck}: waiting for it')
                tap(wait)
                continue
        for n in seen:
            if (app is None or n.get('package') == app) and re.search(pattern, words(n), re.I):
                return n
        time.sleep(1)
    if not must:
        return None
    shot('failed')
    print('on screen:', [words(n)[:60] for n in seen if words(n)][:60])
    print('in front:', front())
    print(sh('logcat -d -b crash', check=False)[-5000:])
    print(sh(f"logcat -d -b main,system | grep -iE '{APP}|webview|chromium|lowmemory' | tail -60", check=False)[-9000:])
    raise SystemExit(f'not found: {pattern}')


def tap(n):
    x1, y1, x2, y2 = map(int, re.findall(r'\d+', n['bounds']))
    sh(f'input tap {(x1 + x2) // 2} {(y1 + y2) // 2}')


def go(pattern, then, seconds=60, tries=4):
    """Taps, and taps again when nothing came of it: an emulator without a graphics chip loses taps while it draws the 3D shoe."""
    for n in range(tries):
        target = find(pattern, seconds, must=n == 0)
        if target is not None:
            tap(target)
        there = find(then, 20, must=n == tries - 1)
        if there is not None:
            return there
        print(f'  nothing came of the tap on {pattern}: once more')
    return None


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
