"""Observe a real Safari download and Finder open on a disposable hosted Mac."""

from functools import partial
from hashlib import file_digest
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import subprocess
import sys
from threading import Thread
from time import monotonic, sleep


def run(*args):
    return subprocess.check_output(args, text=True, stderr=subprocess.STDOUT, timeout=15).strip()


def ui(script):
    return run('/usr/bin/osascript', '-e', script)


def wait_for(test):
    deadline = monotonic() + 55
    while monotonic() < deadline:
        if result := test():
            return result
        sleep(1)
    raise TimeoutError('The expected desktop action did not finish.')


class Download(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Content-Disposition', 'attachment; filename="Tavern-Born-1.2.0-arm64.dmg"')
        super().end_headers()


def finder_open(path):
    run('/usr/bin/open', '-R', str(path))
    sleep(2)
    selected = ui('tell application "Finder" to get POSIX path of '
                  '(item 1 of (get selection) as alias)')
    if Path(selected) != path:
        raise SystemExit('Finder did not select the expected test item.')
    ui('tell application "System Events" to tell process "Finder"\n'
       'set frontmost to true\nkeystroke "o" using command down\nend tell')


def allow_loopback_download():
    return ui('''
tell application "System Events" to tell process "Safari"
  repeat with pageWindow in windows
    repeat with consent in sheets of pageWindow
      repeat with label in static texts of consent
        set wording to value of label as text
        if wording contains "download" and wording contains "127.0.0.1" then
          if exists button "Allow" of consent then
            click button "Allow" of consent
            return "Allowed the loopback download with Safari’s normal dialog."
          end if
        end if
      end repeat
    end repeat
  end repeat
  return ""
end tell
''')


def sha256(path):
    with path.open('rb') as stream:
        return file_digest(stream, 'sha256').hexdigest()


if (
    sys.platform != 'darwin' or os.uname().machine != 'arm64'
    or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted'
    or os.environ.get('GITHUB_ACTIONS') != 'true'
):
    raise SystemExit('This probe requires a disposable hosted Apple Silicon runner.')

print(run('/usr/bin/sw_vers'), flush=True)
print(run('/usr/bin/csrutil', 'status'), flush=True)
gatekeeper = run('/usr/sbin/spctl', '--status')
print(gatekeeper, flush=True)
if 'assessments enabled' not in gatekeeper:
    raise SystemExit('Gatekeeper assessment is unavailable at its existing settings.')
if run('/usr/bin/stat', '-f', '%Su', '/dev/console') != run('/usr/bin/id', '-un'):
    raise SystemExit('The runner account does not own the logged-in desktop.')
print('Finder menu availability:', ui('tell application "System Events" to tell process "Finder" '
                                     'to count menu bars'), flush=True)

name = 'Tavern-Born-1.2.0-arm64.dmg'
candidate, = Path(sys.argv[1]).rglob(name)
download = Path.home() / 'Downloads' / name
if download.exists():
    raise SystemExit('The disposable Safari download path was already occupied.')
expected = sha256(candidate)


def downloaded():
    if download.is_file() and download.stat().st_size == candidate.stat().st_size:
        return True
    if message := allow_loopback_download():
        print(message, flush=True)
    return False


with ThreadingHTTPServer(('127.0.0.1', 0), partial(Download, directory=candidate.parent)) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        run('/usr/bin/open', '-a', 'Safari', f'http://127.0.0.1:{server.server_port}/{name}')
        sleep(5)
        try:
            wait_for(downloaded)
        except TimeoutError:
            print('Safari windows:', ui('tell application "System Events" to tell process "Safari" '
                                       'to get name of every window'), flush=True)
            print('Files in the disposable Downloads folder:',
                  ', '.join(path.name for path in download.parent.glob('*')), flush=True)
            raise
    finally:
        server.shutdown()
if sha256(download) != expected:
    raise SystemExit('Safari did not save the exact candidate bytes.')
tag = run('/usr/bin/xattr', '-p', 'com.apple.quarantine', str(download))
if tag.split(';')[2] != 'Safari':
    raise SystemExit('Safari did not apply its normal quarantine tag.')
print('Safari quarantined the exact candidate:', expected, flush=True)

if any(Path('/Volumes').glob('Tavern Born Installer*')):
    raise SystemExit('Safari opened the candidate automatically before the Finder probe.')
finder_open(download)
app = wait_for(lambda: next(Path('/Volumes').glob('Tavern Born Installer*/Tavern Born Installer.app'), None))
print('Finder mounted the candidate', flush=True)
print('Mounted app quarantine:', run('/usr/bin/xattr', '-p', 'com.apple.quarantine', str(app)), flush=True)
finder_open(app)
sleep(7)
print('Visible dialog processes:', ui('tell application "System Events" to get name of '
                                    'every application process whose visible is true'), flush=True)
print('Gatekeeper after Finder launch:', run('/usr/sbin/spctl', '--status'), flush=True)
