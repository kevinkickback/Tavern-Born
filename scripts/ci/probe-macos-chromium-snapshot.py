"""Exercise the packaged Chromium decoder without starting Electron in the reader."""

from contextlib import ExitStack
import errno
import fcntl
from hashlib import sha256
import json
import os
from pathlib import Path
import stat
import sys
from tempfile import TemporaryDirectory
from time import monotonic, sleep

reader, config, mode = sys.argv[1:]
sys.path.insert(0, reader)
from chromium_snapshot import (
    BLOBS, FILE_FLAGS, IDB, LOCAL_PREFERENCES, MAX_DATABASE_BYTES, PROFILE_NAMES,
    Snapshot, absolute_directory, descriptor, directory, hold_database, limited_names, project,
    regular_file, selected_preferences, selected_rows,
)


def identity(info):
    return info.st_dev, info.st_ino


def databases(stack):
    config_fd = stack.enter_context(absolute_directory(config))
    candidates = {}
    for name in PROFILE_NAMES:
        fd = directory(stack, config_fd, name)
        if fd is not None:
            candidates[identity(os.fstat(fd))] = fd
    if len(candidates) != 1:
        raise ValueError('Expected one physical Chromium profile in the test directory.')
    profile = next(iter(candidates.values()))
    indexed = directory(stack, profile, 'IndexedDB', optional=False)
    local = directory(stack, profile, 'Local Storage', optional=False)
    return (config_fd, profile), (
        directory(stack, indexed, IDB, optional=False),
        directory(stack, local, 'leveldb', optional=False),
        directory(stack, indexed, BLOBS),
    )


def source_identity(parents, stores):
    directories = [
        identity(os.fstat(fd)) if fd is not None else None for fd in (*parents, *stores)
    ]
    locks = [
        identity(os.stat('LOCK', dir_fd=db, follow_symlinks=False)) for db in stores[:2]
    ]
    # Keep filesystem inode numbers exact when crossing the JavaScript boundary.
    return [[str(part) for part in item] if item is not None else None
            for item in (*directories, *locks)]


def occupied(stores, expected_locks):
    refused = []
    for name, db, expected_lock in zip(('IndexedDB', 'Local Storage'), stores, expected_locks):
        with ExitStack() as attempt:
            lock = attempt.enter_context(descriptor('LOCK', os.O_RDWR | FILE_FLAGS, parent=db))
            actual = [str(part) for part in identity(regular_file(lock, 0))]
            if actual != expected_lock:
                raise ValueError('The live lock file was replaced before opening.')
            try:
                fcntl.lockf(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError as error:
                if error.errno not in (errno.EACCES, errno.EAGAIN):
                    raise
                refused.append(name)
    return refused


def inventory(parent):
    files = {}
    for name in limited_names(parent):
        info = os.stat(name, dir_fd=parent, follow_symlinks=False)
        tag = (identity(info), info.st_mode, info.st_size, info.st_mtime_ns)
        if stat.S_ISDIR(info.st_mode):
            with ExitStack() as stack:
                child = directory(stack, parent, name, optional=False)
                files[name] = (tag, inventory(child))
        elif name == 'LOCK':
            # Closing another file descriptor for this inode would release our record lock.
            files[name] = tag
        else:
            with descriptor(name, os.O_RDONLY | FILE_FLAGS, parent=parent) as fd:
                regular_file(fd, MAX_DATABASE_BYTES)
                digest = sha256()
                for block in iter(lambda: os.read(fd, 256 * 1024), b''):
                    digest.update(block)
                files[name] = (tag, digest.hexdigest())
    return files


def capture():
    with ExitStack() as stack:
        parents, stores = databases(stack)
        indexed, local, blobs = stores
        locks = [hold_database(stack, db) for db in stores[:2]]
        fingerprint = source_identity(parents, stores)
        original = [inventory(db) if db is not None else None for db in stores]
        with TemporaryDirectory(prefix='tavern-born-macos-snapshot-') as temporary:
            snapshot = Snapshot()
            root = Path(temporary)
            snapshot.leveldb(indexed, root / IDB)
            snapshot.leveldb(local, root / 'local')
            if blobs is not None:
                snapshot.blobs(blobs, root / BLOBS)
            rows = selected_rows(root / IDB, root / BLOBS if blobs is not None else None)
            result = project(rows, selected_preferences(root / 'local'))
        if original != [inventory(db) if db is not None else None for db in stores]:
            raise ValueError('A source file changed while reading the private snapshot.')
        with ExitStack() as observed:
            current_parents, current = databases(observed)
            if fingerprint != source_identity(current_parents, current) or any(
                identity(os.stat('LOCK', dir_fd=db, follow_symlinks=False)) != identity(os.fstat(lock))
                for db, lock in zip(current, locks)
            ):
                raise ValueError('The original Chromium profile or lock files changed.')
        return {
            'source': fingerprint,
            'sourceSha256': sha256(json.dumps(original, sort_keys=True).encode('ascii')).hexdigest(),
            'revision': result['revision'],
            'characters': result['payload']['characters'],
            'preferences': result['payload']['playerState'][LOCAL_PREFERENCES],
        }


if mode == 'held':
    deadline = monotonic() + 8
    while True:
        fingerprint, held = None, []
        try:
            with ExitStack() as source:
                parents, stores = databases(source)
                fingerprint = source_identity(parents, stores)
                held = occupied(stores, fingerprint[-2:])
            if len(held) == 2:
                with ExitStack() as observed:
                    if fingerprint != source_identity(*databases(observed)):
                        raise ValueError('The live profile or lock files changed.')
        except FileNotFoundError:
            fingerprint, held = None, []
        if len(held) == 2 or monotonic() >= deadline:
            break
        sleep(0.2)
    print(json.dumps({'occupied': held, 'source': fingerprint}))
elif mode == 'closed':
    print(json.dumps(capture()))
else:
    raise ValueError('Expected held or closed test mode.')
