"""Hold a macOS Chromium profile through native bundle publication and activation."""

from base64 import b64decode
from contextlib import ExitStack, contextmanager
import gzip
from io import BytesIO
from hashlib import sha256
import json
import os
from pathlib import Path
import pwd
import re
import signal
import socket
import sys
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parent))
from chromium_snapshot import (
    BLOBS, IDB, MAX_PAYLOAD_BYTES, MIB, PROFILE_NAMES, absolute_directory, check_owner, directory,
    hold_database, json_bytes, read_file,
)
from migrate import capture_snapshot, publish

UUID = re.compile(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}')
DIGEST = re.compile(r'[a-f0-9]{64}')
SEAL_REQUEST = 'TAVERN_BORN_SEAL_SOURCE_V1'
RELEASE = b'TAVERN_BORN_RELEASE_SOURCE_V1\n'


class ActivationError(Exception):
    """A static diagnostic safe to print without revealing library contents."""


@contextmanager
def activation_step(label):
    try:
        yield
    except ActivationError:
        raise
    except Exception as error:
        raise ActivationError(f'{label}: {type(error).__name__}') from None


def identity(info):
    return info.st_dev, info.st_ino


def select_source(stack, config, profile):
    parent = stack.enter_context(absolute_directory(config))
    check_owner(parent)
    selected = directory(stack, parent, profile.name, optional=False)
    current = identity(os.fstat(selected))
    for name in PROFILE_NAMES:
        candidate = directory(stack, parent, name)
        if candidate is not None and identity(os.fstat(candidate)) != current:
            raise ValueError('More than one Electron profile was found.')
    indexed = directory(stack, selected, 'IndexedDB')
    local = directory(stack, selected, 'Local Storage')
    stores = (
        directory(stack, indexed, IDB),
        directory(stack, indexed, BLOBS),
        directory(stack, local, 'leveldb'),
    )
    if stores[0] is None and stores[1] is not None:
        raise ValueError('The Electron profile has blobs without the matching database.')
    return (parent, selected, indexed, local), stores


def snapshot_identity(source):
    parents, stores = source
    return tuple(identity(os.fstat(fd)) if fd is not None else None
                 for fd in (*parents, *stores))


def hold_source(profile, workspace):
    config = Path(pwd.getpwuid(os.getuid()).pw_dir).resolve() / 'Library' / 'Application Support'
    if profile.parent != config or profile.name not in PROFILE_NAMES:
        raise ValueError('Expected the current account profile.')
    with ExitStack() as stack:
        source = select_source(stack, config, profile)
        stores = source[1]
        locks = [(db, hold_database(stack, db)) for db in (stores[0], stores[2]) if db is not None]
        original = snapshot_identity(source)

        def recheck():
            with ExitStack() as observed:
                if snapshot_identity(select_source(observed, config, profile)) != original or any(
                    identity(os.stat('LOCK', dir_fd=db, follow_symlinks=False)) != identity(os.fstat(lock))
                    for db, lock in locks
                ):
                    raise ValueError('The held Chromium profile changed.')

        recheck()
        backup = capture_snapshot(stores, preserve_catalog_settings=True)
        recheck()
        if backup is None:
            raise ValueError('No saved library or settings were found.')
        # A repeated capture of the same snapshot should use the same transfer
        # identity. The backup shelf can then reuse its existing exact bytes.
        fingerprint = sha256(json_bytes(backup)).hexdigest()
        backup['payload']['id'] = str(uuid.UUID(hex=fingerprint[:32], version=5))
        contents = json_bytes(backup)
        if len(contents) > MAX_PAYLOAD_BYTES:
            raise ValueError('The captured profile exceeds the migration limit.')
        scratch = stack.enter_context(absolute_directory(workspace))
        check_owner(scratch, private=True)
        publish(scratch, 'macos-source.json', contents)
        print(json.dumps({'profile': str(profile), 'sha256': sha256(contents).hexdigest()}), flush=True)
        # V8 can encode integer property names, which JSON exposes as strings.
        payload = json.loads(contents)['payload']
        del backup, contents
        serve_activation(config, payload, recheck)


def catalog_value(encoded):
    if not isinstance(encoded, str) or len(encoded) > 12 * MIB:
        raise ValueError('Invalid encoded catalog size.')
    with gzip.GzipFile(fileobj=BytesIO(b64decode(encoded, validate=True))) as stream:
        data = stream.read(48 * MIB + 1)
    if len(data) > 48 * MIB:
        raise ValueError('Invalid decoded catalog size.')
    return json.loads(data)


def same_payload(actual, expected):
    if type(actual) is dict and type(expected) is dict:
        return actual.keys() == expected.keys() and all(same_payload(value, expected[key])
                                                       for key, value in actual.items())
    if type(actual) is list and type(expected) is list:
        return len(actual) == len(expected) and all(same_payload(a, b) for a, b in zip(actual, expected))
    if {type(actual), type(expected)} == {int, float}:
        # JavaScript may serialize the same double using an integer JSON token.
        try:
            return float(actual) == float(expected)
        except OverflowError:
            return False
    return type(actual) is type(expected) and actual == expected


def matches_capture(actual, expected):
    if 'catalog' in actual and 'catalog' in expected and actual['catalog'] != expected['catalog']:
        return same_payload({**actual, 'catalog': catalog_value(actual['catalog'])},
                            {**expected, 'catalog': catalog_value(expected['catalog'])})
    return same_payload(actual, expected)


def compare_backups(workspace):
    # Swift supplies the exact bytes it read through checked file descriptors.
    # A comparison never needs access to the source's live Chromium files.
    with absolute_directory(workspace) as folder:
        check_owner(folder, private=True)
        retained, current = (
            json.loads(read_file(folder, name, MAX_PAYLOAD_BYTES + 1024, private=True))
            for name in ('retained.json', 'current.json')
        )
    for backup in (retained, current):
        del backup['payload']['id']
    print('same' if retained['revision'] == current['revision']
          and matches_capture(retained['payload'], current['payload']) else 'different')


def seal(config, payload, request, recheck):
    with activation_step('Control request'):
        command, challenge, frame_hash, device, inode, ident, digest, revision = request.split(' ')
        if (command != SEAL_REQUEST or not all(UUID.fullmatch(item) for item in (challenge, ident, revision))
                or not all(DIGEST.fullmatch(item) for item in (frame_hash, digest))):
            raise ActivationError('Invalid source activation request.')
    target = config / 'com.tavernborn.app'
    with ExitStack() as stack:
        with activation_step('Native directory'):
            destination = stack.enter_context(absolute_directory(target))
            info = check_owner(destination)
            if (str(info.st_dev), str(info.st_ino)) != (device, inode):
                raise ActivationError('The native library changed before activation.')
        with activation_step('Private verification frame'):
            frame = read_file(destination, 'electron-library-verification.json', MAX_PAYLOAD_BYTES + 1024,
                              private=True)
            if sha256(frame).hexdigest() != frame_hash:
                raise ActivationError('The native verification frame changed.')
            proof = json.loads(frame)
            if proof['revision'] != revision or proof['expectedDigest'] != digest:
                raise ActivationError('The native verification identity does not match the request.')
        with activation_step('Held capture comparison'):
            if not matches_capture(proof['payload'], {**payload, 'id': ident}):
                raise ActivationError('The native verification payload does not match the held capture.')
        with activation_step('Source directory and locks'):
            recheck()
        with activation_step('Activation seal'):
            current = stack.enter_context(absolute_directory(target))
            if identity(os.fstat(current)) != identity(info):
                raise ActivationError('The native library changed before sealing.')
            publish(destination, 'electron-library-activation.json', json_bytes({
                'id': ident, 'digest': digest, 'revision': revision, 'frameSha256': frame_hash,
            }))
            if identity(os.stat(target, follow_symlinks=False)) != identity(info):
                raise ActivationError('The native library changed during sealing.')
    return f'TAVERN_BORN_SOURCE_SEALED_V1 {challenge} {frame_hash}\n'.encode('ascii')


def serve_activation(config, payload, recheck):
    with socket.socket(fileno=os.dup(0)) as control, control.makefile('rb') as messages:
        request = messages.readline(513)
        if not request:
            return
        if request == RELEASE:
            return
        if len(request) > 512 or not request.endswith(b'\n'):
            raise ValueError('Invalid source control framing.')
        control.sendall(seal(config, payload, request[:-1].decode('ascii'), recheck))
        if messages.readline(513) not in (b'', RELEASE):
            raise ValueError('Unexpected second activation request.')


if __name__ == '__main__':
    os.umask(0o077)
    signal.alarm(900)
    try:
        if sys.platform != 'darwin':
            raise ValueError('The installer source reader requires macOS.')
        if len(sys.argv) == 3 and sys.argv[1] == '--compare-backups':
            compare_backups(Path(sys.argv[2]))
        else:
            hold_source(*map(Path, sys.argv[1:]))
    except ActivationError as error:
        sys.exit(f'macOS source activation stopped. {error}')
    except Exception as error:
        # A decoder exception may contain private library data.
        sys.exit(f'macOS source transfer stopped ({type(error).__name__}).')
