"""First-launch coordinator for the standard Linux AppImage."""

import errno
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import resource
import signal
import socket
import struct
import subprocess
import sys
import uuid
from contextlib import ExitStack
from tempfile import TemporaryDirectory

# Isolated mode ignores Python paths supplied by the desktop environment.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from chromium_snapshot import (
    BLOBS, DIRECTORY_FLAGS, FILE_FLAGS, IDB, MAX_PAYLOAD_BYTES, MIB, PROFILE_NAMES,
    ProfilePathPermissionError, Snapshot,
    absolute_directory, check_owner, descriptor, directory, hold_database, json_bytes,
    project, read_file, regular_file, selected_preferences, selected_rows,
)

SEAL = 'electron-library-activation.json'
FRAME = 'electron-library-verification.json'
SOURCE_FD = 'TAVERN_BORN_APPIMAGE_SOURCE_FD'
UUID = r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}'
DIGEST = r'[a-f0-9]{64}'
RECEIPT = re.compile(f'({UUID}) ({DIGEST}) ({UUID})')
PROBE = b'{"installed":true,"classify":true}'
TIMEOUT = 120


def sha(data):
    return hashlib.sha256(data).hexdigest()


def framed(data):
    return struct.pack('>I', len(data)) + data


def publish(parent, name, data):
    temporary = f'.pending-{uuid.uuid4()}'
    try:
        with descriptor(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, parent=parent) as fd:
            with os.fdopen(os.dup(fd), 'wb') as stream:
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
        try:
            os.link(temporary, name, src_dir_fd=parent, dst_dir_fd=parent, follow_symlinks=False)
        except FileExistsError:
            if read_file(parent, name, len(data), private=True) != data:
                raise ValueError('The existing transfer record does not match this library.') from None
        os.unlink(temporary, dir_fd=parent)
        os.fsync(parent)
    except BaseException:
        try:
            os.unlink(temporary, dir_fd=parent)
        except FileNotFoundError:
            pass
        raise


def database_paths(stack, config):
    with_sources = []
    for name in PROFILE_NAMES:
        profile = directory(stack, config, name)
        indexed = directory(stack, profile, 'IndexedDB')
        idb = directory(stack, indexed, IDB)
        blobs = directory(stack, indexed, BLOBS)
        local = directory(stack, directory(stack, profile, 'Local Storage'), 'leveldb')
        if blobs is not None and idb is None:
            raise ValueError('The Electron profile has blobs without the matching database.')
        if idb is not None or local is not None:
            with_sources.append((idb, blobs, local))
    return with_sources


def sources(stack, config, appimage):
    raw = os.environ.get('XDG_CONFIG_HOME')
    if raw and not os.path.isabs(raw):
        raise ValueError('The Electron config path is relative.')
    # The desktop permits a configured XDG root or home directory to be a
    # symlink. Resolve that root and keep app-specific children descriptor-relative.
    candidates = [Path(config).resolve()] if os.path.lexists(config) else []
    image = os.environ.get('APPIMAGE') if appimage else None
    if image and Path(image).is_absolute():
        # AppImage portable sidecars belong to the original file. Discover the
        # official release names beside the new download without opening any image.
        for version in ('1.0.0', '1.1.0'):
            legacy_name = f'Tavern-Born-{version}.AppImage'
            folder = Path(image).parent
            candidates.extend((folder / f'{legacy_name}.config', folder / f'{legacy_name}.home/.config'))
    roots = set()
    profiles = []
    for path in candidates:
        if not os.path.lexists(path):
            continue
        fd = stack.enter_context(absolute_directory(path))
        if fd is not None:
            info = os.fstat(fd)
            identity = (info.st_dev, info.st_ino)
            if identity not in roots:
                roots.add(identity)
                profiles.extend(database_paths(stack, fd))
    if len(profiles) > 1:
        raise ValueError('More than one Electron profile was found.')
    return next(iter(profiles), None)


def identity(info):
    return info.st_dev, info.st_ino


def require_current_source(config, expected, locks, appimage):
    with ExitStack() as observed:
        current = sources(observed, config, appimage)
        if current is None or [
            identity(os.fstat(fd)) if fd is not None else None for fd in current
        ] != [
            identity(os.fstat(fd)) if fd is not None else None for fd in expected
        ]:
            raise ValueError('The Electron profile directory changed during migration.')
        if any(
            identity(os.stat('LOCK', dir_fd=db, follow_symlinks=False)) != identity(os.fstat(lock))
            for db, lock in locks
        ):
            raise ValueError('The Electron lock file changed during migration.')


def capture_snapshot(source, *, preserve_catalog_settings=False):
    idb, blobs, local = source
    with TemporaryDirectory(prefix='tavern-born-migration-') as temporary:
        folder = Path(temporary)
        snapshot = Snapshot()
        if blobs is not None:
            snapshot.blobs(blobs, folder / BLOBS)
        rows = {}
        if idb is not None:
            snapshot.leveldb(idb, folder / IDB)
            rows = selected_rows(folder / IDB, folder / BLOBS if blobs is not None else None)
        preferences = {}
        if local is not None:
            snapshot.leveldb(local, folder / 'local')
            preferences = selected_preferences(folder / 'local')
        return project(rows, preferences, preserve_catalog_settings=preserve_catalog_settings)


def capture(stack, source, config, appimage):
    idb, _, local = source
    locks = [(db, hold_database(stack, db)) for db in (idb, local) if db is not None]
    require_current_source(config, source, locks, appimage)
    return capture_snapshot(source), locks


def receiver(executable, mode, data):
    result = subprocess.run(
        [executable, f'--{mode}-electron-profile'],
        input=framed(data), stdout=subprocess.PIPE, check=True, timeout=TIMEOUT,
    )
    if len(result.stdout) > 512:
        raise ValueError('The profile transfer returned an oversized receipt.')
    return result.stdout.decode('ascii').removesuffix('\n')


def probe(executable, request):
    prefix = f'TAVERN_BORN_POSIX_HANDOFF_PROBE_V1 {sha(request)} '
    receipt = receiver(executable, 'probe', request)
    if not receipt.startswith(prefix):
        raise ValueError('The profile did not return a matching probe receipt.')
    return receipt[len(prefix):]


def promote(executable, destination, identity, proof, check_source):
    ident, digest, revision = identity
    checksum = sha(proof)
    control, source = socket.socketpair()
    with control, source:
        source.settimeout(30)
        with subprocess.Popen(
            [executable, '--promote-electron-profile', '--retain-electron-source-fd'],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, pass_fds=(control.fileno(),),
            env={**os.environ, SOURCE_FD: str(control.fileno())},
        ) as child:
            control.close()
            try:
                child.stdin.write(framed(proof))
                child.stdin.flush()
                ready = child.stdout.readline(513).decode('ascii')
                prefix = f'TAVERN_BORN_HANDOFF_READY_V1 {ident} {checksum} {revision} '
                challenge = ready[len(prefix):].removesuffix('\n')
                if not ready.startswith(prefix) or not re.fullmatch(UUID, challenge):
                    raise ValueError('The verified library did not request matching activation.')
                child.stdin.write(framed(f'TAVERN_BORN_HANDOFF_GRANT_V1 {challenge}'.encode('ascii')))
                child.stdin.close()
                info = os.fstat(destination)
                request = (
                    f'TAVERN_BORN_SEAL_SOURCE_V1 {challenge} {checksum} '
                    f'{info.st_dev} {info.st_ino} {ident} {digest} {revision}\n'
                ).encode('ascii')
                with source.makefile('rb') as stream:
                    if stream.readline(513) != request:
                        raise ValueError('Activation did not identify the held profile and frame.')
                saved = read_file(destination, FRAME, MAX_PAYLOAD_BYTES + 1024, private=True)
                if saved != proof:
                    raise ValueError('The saved verification frame changed before activation.')
                check_source()
                publish(destination, SEAL, json_bytes({
                    'id': ident, 'digest': digest, 'revision': revision, 'frameSha256': checksum,
                }))
                source.sendall(f'TAVERN_BORN_SOURCE_SEALED_V1 {challenge} {checksum}\n'.encode('ascii'))
                receipt = child.stdout.readline(513)
                expected = f'TAVERN_BORN_POSIX_HANDOFF_COMMIT_V1 {ident} {checksum} {revision}\n'
                if receipt != expected.encode('ascii') or child.wait(timeout=TIMEOUT) != 0:
                    raise ValueError('The activated library did not return the commit receipt.')
            finally:
                if child.poll() is None:
                    child.kill()


def transfer(executable, destination, shelf, backup, check_source):
    # Source content determines the retry identity. Different saves get a new
    # ID, so a staged retry can atomically replace only its own earlier import.
    fingerprint = sha(json_bytes(backup))
    ident = str(uuid.UUID(hex=fingerprint[:32], version=5))
    backup['payload']['id'] = ident
    contents = json_bytes(backup)
    if len(contents) > MAX_PAYLOAD_BYTES:
        raise ValueError('The Electron profile exceeds the migration size limit.')
    publish(shelf, f'{ident}.json', contents)

    previous = probe(executable, b'{}')
    prior = RECEIPT.fullmatch(previous)
    if previous != 'empty' and prior is None:
        raise ValueError('The existing staged profile could not be identified.')
    if prior is None or prior[1] != ident:
        request = backup['payload']
        if prior is not None:
            saved = json.loads(read_file(shelf, f'{prior[1]}.json', MAX_PAYLOAD_BYTES, private=True))
            request = {'payload': request, 'previous': {'revision': prior[3], 'payload': saved['payload']}}
        data = json_bytes(request)
        stage = receiver(executable, 'stage', data)
        if not re.fullmatch(f'TAVERN_BORN_POSIX_HANDOFF_STAGE_V1 {ident} {sha(data)} {UUID}', stage):
            raise ValueError('The staged library did not return a matching receipt.')
        prior = RECEIPT.fullmatch(probe(executable, b'{}'))
    if prior is None or prior[1] != ident:
        raise ValueError('The staged library changed before verification.')
    proof = json_bytes({'revision': prior[3], 'payload': backup['payload'], 'expectedDigest': prior[2]})
    if receiver(executable, 'verify', proof) != (
        f'TAVERN_BORN_POSIX_HANDOFF_VERIFY_V1 {ident} {sha(proof)} {prior[3]}'
    ):
        raise ValueError('The reopened library did not return a matching verification receipt.')
    promote(executable, destination, prior.groups(), proof, check_source)


def migrate(executable, config, path, package='appimage'):
    if package not in ('appimage', 'debian'):
        raise ValueError('Unsupported Linux package.')
    appimage = package == 'appimage'
    shelf_name = f'electron-{package}-backups'
    destination_path = Path(path).resolve()
    home = None
    if not appimage:
        try:
            home = Path.home()
        except RuntimeError:
            # A valid custom XDG path can be used without a discoverable home.
            pass
    # The default Debian data path may have group-writable intermediate
    # directories beneath a private home. Custom or redirected paths use
    # the ordinary checks, as does the application directory itself.
    private_home = home if (
        home is not None
        and destination_path == Path(path) == home / '.local/share/com.tavernborn.app'
    ) else None
    with ExitStack() as stack:
        destination = stack.enter_context(absolute_directory(destination_path, private_home=private_home))
        if destination is not None and read_file(destination, SEAL, 1024, private=True, optional=True):
            return 0
        source = sources(stack, config, appimage)
        if source is None:
            return 0
        destination = stack.enter_context(absolute_directory(
            destination_path, create=True, private_home=private_home,
        ))
        check_owner(destination)
        lease = stack.enter_context(descriptor(
            f'{package}-reader.lock' if not appimage else 'appimage-transfer.lock', os.O_RDWR | os.O_CREAT | FILE_FLAGS, parent=destination,
        ))
        regular_file(lease, 0, private=True)
        try:
            fcntl.flock(lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return 75
        if read_file(destination, SEAL, 1024, private=True, optional=True):
            return 0
        profile = probe(executable, PROBE)
        if profile in ('transferred', 'existing', 'uncertain'):
            return 0
        if profile != 'pending':
            raise ValueError('The Tauri profile could not be classified.')
        previous_limit = resource.getrlimit(resource.RLIMIT_AS)
        limit = 3 * 1024 * MIB
        if previous_limit[0] != resource.RLIM_INFINITY:
            limit = min(limit, previous_limit[0])
        resource.setrlimit(resource.RLIMIT_AS, (limit, previous_limit[1]))
        try:
            backup, locks = capture(stack, source, config, appimage)
        finally:
            resource.setrlimit(resource.RLIMIT_AS, previous_limit)
        if backup is None:
            return 10
        try:
            os.mkdir(shelf_name, 0o700, dir_fd=destination)
            os.fsync(destination)
        except FileExistsError:
            pass
        shelf = directory(stack, destination, shelf_name, optional=False)
        check_owner(shelf, private=True)
        transfer(executable, destination, shelf, backup,
                 lambda: require_current_source(config, source, locks, appimage))
        return 0


def expired(_signal, _frame):
    raise TimeoutError('The Linux save transfer did not finish in time.')


if __name__ == '__main__':
    os.umask(0o077)
    signal.signal(signal.SIGALRM, expired)
    signal.alarm(600)
    try:
        sys.exit(migrate(*sys.argv[1:]))
    except ProfilePathPermissionError as error:
        print(f'Linux save transfer stopped. {error}', file=sys.stderr)
        sys.exit(1)
    except (BlockingIOError, PermissionError) as error:
        if error.errno in (errno.EAGAIN, errno.EACCES):
            print('The Electron profile is locked or inaccessible.', file=sys.stderr)
            sys.exit(1)
        print('The Electron profile could not be accessed.', file=sys.stderr)
        sys.exit(1)
    except Exception as error:
        # Decoder exceptions can include saved record contents.
        print(f'Linux save transfer stopped ({type(error).__name__}).', file=sys.stderr)
        sys.exit(1)
