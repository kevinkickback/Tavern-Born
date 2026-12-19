"""Read the released Electron file-origin databases from a locked private snapshot."""

import base64
import fcntl
import gzip
import json
import os
from pathlib import PurePath
import re
import stat
import struct
from contextlib import ExitStack, contextmanager
from tempfile import TemporaryDirectory

from ccl_chromium_reader.ccl_chromium_indexeddb import DatabaseMetadataType, IndexedDb, IdbKey, WrappedDatabase
from ccl_chromium_reader.ccl_chromium_localstorage import decode_string
from ccl_chromium_reader.serialization_formats.ccl_v8_value_deserializer import Deserializer
from ccl_chromium_reader.storage_formats.ccl_leveldb import (
    KeyState, LdbFile, LogFile, ManifestFile, RawLevelDb,
)
from ccl_simplesnappy.ccl_simplesnappy import check_masked_crc

MIB = 1024 * 1024
MAX_LIBRARY_BYTES = 64 * MIB
MAX_PAYLOAD_BYTES = 124 * MIB
MAX_DECODED_BLOCK = 112 * MIB
MAX_DATABASE_BYTES = 512 * MIB
MAX_DATABASE_FILES = 8192
IDB = 'file__0.indexeddb.leveldb'
BLOBS = 'file__0.indexeddb.blob'
PROFILE_NAMES = ('tavern-born', 'Tavern-Born')
PREFERENCES = 'app-preferences-storage'
PORTRAITS = 'tavern-born-saved-portraits-v1'
CATALOG = 'game-data-storage'
CHARACTERS = 'character-storage'
REVISION = 'character-storage-revision'
LOCAL_PREFERENCES = 'desktop-migration-local-preferences-v1'
THEME_KEYS = {'themeAccent': 'tb.theme.accent', 'themeAppearance': 'tb.theme.appearance'}
LOCAL_KEYS = ('tb:sheet-export-preferences:v1', 'tb:bundled-srd-intro:v1', *THEME_KEYS.values())
IDB_KEYS = {CHARACTERS, REVISION, PREFERENCES, PORTRAITS, CATALOG}
MANIFEST = re.compile(r'MANIFEST-\d{6,}')
DATA_FILE = re.compile(r'(\d{6,})\.(log|ldb|sst)')
BLOB_COMPONENT = re.compile(r'[0-9a-f]+')
DIRECTORY_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
FILE_FLAGS = os.O_NOFOLLOW | os.O_NONBLOCK


def json_bytes(value):
    return json.dumps(value, ensure_ascii=True, allow_nan=False, separators=(',', ':')).encode('ascii')


@contextmanager
def descriptor(name, flags, *, parent=None, mode=0o600, optional=False):
    try:
        fd = os.open(name, flags, mode, dir_fd=parent)
    except FileNotFoundError:
        if not optional:
            raise
        yield None
        return
    try:
        yield fd
    finally:
        os.close(fd)


def check_owner(fd, *, private=False):
    info = os.fstat(fd)
    if info.st_uid != os.getuid() or info.st_mode & (0o077 if private else 0o022):
        raise ValueError('The profile contains a file or directory with unexpected ownership.')
    return info


class ProfilePathPermissionError(ValueError):
    """Permission check on a profile path, with no decoded record values."""


@contextmanager
def absolute_directory(path, *, create=False, private_home=None):
    path = PurePath(path)
    parts = path.parts
    if not parts or parts[0] != '/' or '..' in parts:
        raise ValueError('The profile directory needs an absolute local path.')
    with ExitStack() as stack:
        current = stack.enter_context(descriptor('/', DIRECTORY_FLAGS))
        inside_private_home = False
        home_depth = len(private_home.parts) if (
            private_home is not None and path.is_relative_to(private_home)
        ) else 0
        for depth, name in enumerate(parts[1:], start=2):
            if create:
                try:
                    os.mkdir(name, mode=0o700, dir_fd=current)
                    os.fsync(current)
                except FileExistsError:
                    pass
            child = stack.enter_context(descriptor(
                name, DIRECTORY_FLAGS, parent=current, optional=not create,
            ))
            if child is None:
                yield None
                return
            info = os.fstat(child)
            owned = info.st_uid == os.getuid()
            root_sticky = info.st_uid == 0 and bool(info.st_mode & stat.S_ISVTX)
            private_parent = (
                inside_private_home and depth < len(parts) and owned and not info.st_mode & 0o002
            )
            if info.st_uid not in (0, os.getuid()) or (
                info.st_mode & 0o022 and not (root_sticky or private_parent)
            ):
                directory_path = str(PurePath(*parts[:depth]))
                raise ProfilePathPermissionError(
                    f'Check the ownership and write permissions for {directory_path!r}.'
                )
            if depth == home_depth:
                inside_private_home = owned and not info.st_mode & 0o077
            current = child
        yield current


def directory(stack, parent, name, *, optional=True):
    if parent is None:
        return None
    fd = stack.enter_context(descriptor(name, DIRECTORY_FLAGS, parent=parent, optional=optional))
    if fd is not None:
        check_owner(fd)
    return fd


def regular_file(fd, maximum, *, private=False):
    info = check_owner(fd, private=private)
    if not stat.S_ISREG(info.st_mode) or (not private and info.st_nlink != 1) or info.st_size > maximum:
        raise ValueError('The profile contains an unsupported file.')
    return info


def read_file(parent, name, maximum, *, private=False, optional=False):
    with descriptor(name, os.O_RDONLY | FILE_FLAGS, parent=parent, optional=optional) as fd:
        if fd is None:
            return None
        info = regular_file(fd, maximum, private=private)
        with os.fdopen(os.dup(fd), 'rb') as source:
            data = source.read(info.st_size + 1)
        if len(data) != info.st_size:
            raise ValueError('The profile file changed during the read.')
        return data


def hold_database(stack, db):
    lock = stack.enter_context(descriptor('LOCK', os.O_RDWR | FILE_FLAGS, parent=db))
    regular_file(lock, 0)
    # Chromium LevelDB uses POSIX record locks. flock would not contend.
    fcntl.lockf(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    return lock


class Snapshot:
    def __init__(self):
        self.bytes_remaining = MAX_DATABASE_BYTES
        self.files_remaining = MAX_DATABASE_FILES

    def copy(self, parent, name, target, *, expected=None):
        self.files_remaining -= 1
        if self.files_remaining < 0:
            raise ValueError('The source profile contains too many database files.')
        with descriptor(name, os.O_RDONLY | FILE_FLAGS, parent=parent) as fd:
            info = regular_file(fd, self.bytes_remaining)
            if expected is not None and info.st_size != expected:
                raise ValueError('An active LevelDB file has the wrong size.')
            self.bytes_remaining -= info.st_size
            remaining = info.st_size
            with target.open('xb') as output:
                while remaining:
                    block = os.read(fd, min(remaining, 256 * 1024))
                    if not block:
                        raise ValueError('An active LevelDB file ended early.')
                    output.write(block)
                    remaining -= len(block)
                if os.read(fd, 1):
                    raise ValueError('An active LevelDB file changed during the copy.')

    def blobs(self, origin, target, depth=0):
        target.mkdir()
        for name in limited_names(origin):
            if not BLOB_COMPONENT.fullmatch(name):
                raise ValueError('An IndexedDB blob has an unexpected path.')
            if depth == 2:
                self.copy(origin, name, target / name)
            else:
                with ExitStack() as stack:
                    self.blobs(directory(stack, origin, name, optional=False), target / name, depth + 1)

    def leveldb(self, origin, target):
        target.mkdir()
        data = read_file(origin, 'CURRENT', 128)
        name = data.decode('ascii').strip()
        if not MANIFEST.fullmatch(name):
            raise ValueError('The LevelDB manifest name is invalid.')
        (target / 'CURRENT').write_bytes(data)
        manifest = target / name
        self.copy(origin, name, manifest)
        verify_log(manifest)
        tables = {}
        active_log = prior_log = None
        with checked(ManifestFile(manifest)) as edits:
            for edit in edits:
                if edit.log_number is not None:
                    active_log = edit.log_number
                if edit.prev_log_number is not None:
                    prior_log = edit.prev_log_number
                for table in edit.deleted_files:
                    tables.pop((table.level, table.file_no), None)
                for table in edit.new_files:
                    tables[table.level, table.file_no] = table.file_size
        active_tables = {number: size for (_, number), size in tables.items()}
        if active_log is None or len(active_tables) != len(tables):
            raise ValueError('The LevelDB manifest is incomplete.')
        required_logs = {number for number in (active_log, prior_log) if number}
        for name in limited_names(origin):
            match = DATA_FILE.fullmatch(name)
            if not match:
                continue
            number, extension = int(match[1]), match[2]
            staged = target / name
            if extension == 'log' and (number >= active_log or number == prior_log):
                self.copy(origin, name, staged)
                verify_log(staged)
                with checked(LogFile(staged)) as log:
                    for _ in log:
                        pass
                required_logs.discard(number)
            elif extension in ('ldb', 'sst') and number in active_tables:
                self.copy(origin, name, staged, expected=active_tables.pop(number))
                with checked(CheckedTable(staged)) as table:
                    for _ in table:
                        pass
        if active_tables or required_logs:
            raise ValueError('The LevelDB database is missing active files.')


def limited_names(fd):
    with os.scandir(fd) as entries:
        for index, entry in enumerate(entries):
            if index >= MAX_DATABASE_FILES:
                raise ValueError('The source database contains too many entries.')
            yield entry.name


@contextmanager
def checked(reader):
    try:
        yield reader
        if reader.damage:
            raise ValueError('The active LevelDB file is damaged.')
    finally:
        reader.close()


class CheckedTable(LdbFile):
    def _read_block(self, handle, stream):
        table_end = os.fstat(stream.fileno()).st_size - self.FOOTER_SIZE
        if not (0 <= handle.offset < table_end and 0 < handle.length <= MAX_DECODED_BLOCK
                and handle.offset + handle.length + self.BLOCK_TRAILER_SIZE <= table_end):
            raise ValueError('The LevelDB table block exceeds the allowed bounds.')
        if not self._block_checksum_matches(handle, stream):
            raise ValueError('The LevelDB table block checksum is invalid.')
        stream.seek(handle.offset + handle.length)
        compression = stream.read(1)
        if compression == b'\x01':
            stream.seek(handle.offset)
            check_snappy_header(stream.read(min(5, handle.length)))
        elif compression != b'\x00':
            raise ValueError('The table uses unsupported compression.')
        return super()._read_block(handle, stream)


def check_snappy_header(header):
    length = 0
    for index, byte in enumerate(header):
        length |= (byte & 0x7f) << (7 * index)
        if byte < 0x80:
            if length <= MAX_DECODED_BLOCK:
                return
            break
    raise ValueError('The decoded Snappy block exceeds the allowed bounds.')


def verify_log(path):
    fragment = False
    with path.open('rb') as stream:
        while block := stream.read(LogFile.LOG_BLOCK_SIZE):
            position = 0
            while len(block) - position >= LogFile.LOG_ENTRY_HEADER_SIZE:
                checksum, size, kind = struct.unpack_from('<IHB', block, position)
                if not (checksum or size or kind) and not any(block[position:]):
                    break
                start = position + LogFile.LOG_ENTRY_HEADER_SIZE
                end = start + size
                if (kind not in (1, 2, 3, 4) or end > len(block)
                        or fragment != (kind in (3, 4))):
                    raise ValueError('The LevelDB recovery log contains an invalid record.')
                if not check_masked_crc(checksum, bytes([kind]) + block[start:end]):
                    raise ValueError('The LevelDB recovery log checksum is invalid.')
                fragment = kind in (2, 3)
                position = end
            if any(block[position:]):
                raise ValueError('The LevelDB recovery log contains invalid padding.')
    if fragment:
        raise ValueError('The LevelDB recovery log ended during a record.')


class SelectedIndex(IndexedDb):
    def _cache_records(self):
        latest = {}
        for record in self._db.iterate_records_raw():
            key = record.user_key
            if key not in latest or latest[key].seq < record.seq:
                latest[key] = record
        self._fetched_records = [record for record in latest.values() if record.state == KeyState.Live]

    def read_record_precursor(self, key, db_id, store_id, buffer, *args, **kwargs):
        if buffer.startswith(b'\xff\x11\x02'):
            check_snappy_header(buffer[3:8])
        return super().read_record_precursor(key, db_id, store_id, buffer, *args, **kwargs)


def selected_rows(origin, blobs):
    # Reuse the pinned reader's metadata and Blink deserializer while admitting
    # only the latest live values for this app's exact database/store/key tuple.
    with SelectedIndex(origin, blobs) as db:
        matches = [item for item in db.global_metadata.db_ids if item.name == 'keyval-store']
        if not matches:
            return {}
        if len(matches) != 1 or matches[0].origin != 'file__0@1':
            raise ValueError('The Electron database identity is ambiguous.')
        db_id = matches[0].dbid_no
        count = db.get_database_metadata(db_id, DatabaseMetadataType.MaximumObjectStoreId)
        if count is None or not 0 < count <= 16:
            raise ValueError('The Electron database has an unexpected store count.')
        stores = [store for store in WrappedDatabase(db, matches[0]) if store.name == 'keyval']
        if len(stores) != 1:
            raise ValueError('The Electron save store is missing or ambiguous.')
        store_id = stores[0].object_store_id
        prefix = db.make_prefix(db_id, store_id, 1)
        keys = {prefix + b'\x01' + bytes([len(key)]) + key.encode('utf-16-be') for key in IDB_KEYS}
        external = db.make_prefix(db_id, store_id, 3)
        db._fetched_records = [
            record for record in db._fetched_records
            if record.user_key in keys or record.user_key.startswith(external)
        ]
        expected = {IdbKey(record.user_key[len(prefix):]).value for record in db._fetched_records
                    if record.user_key in keys}
        values = {record.key.value: record.value for record in db.iterate_records(db_id, store_id)}
        if values.keys() != expected:
            raise ValueError('A selected Electron save could not be decoded.')
        return values


def selected_preferences(origin):
    # Chromium Local Storage keys are origin, NUL, then the encoded script key.
    keys = {b'_file://\x00\x01' + key.encode('ascii'): key for key in LOCAL_KEYS}
    keys.update({b'_file://\x00\x00' + key.encode('utf-16-le'): key for key in LOCAL_KEYS})
    latest = {}
    with RawLevelDb(origin) as db:
        for record in db.iterate_records_raw():
            key = keys.get(record.user_key)
            if key is not None and (key not in latest or record.seq > latest[key].seq):
                latest[key] = record
    return {key: decode_string(row.value) for key, row in latest.items() if row.state == KeyState.Live}


def live_value(value):
    # JSON.stringify omits undefined properties from live character objects.
    if type(value) is dict:
        return {key: live_value(item) for key, item in value.items() if item is not Deserializer.Undefined}
    if type(value) is list:
        return [live_value(item) for item in value]
    return value


def project(rows, local, *, preserve_catalog_settings=False):
    players = {key: rows[key] for key in (PREFERENCES, PORTRAITS) if key in rows}
    if PREFERENCES in players:
        state = players[PREFERENCES]['state']
        for prop, key in THEME_KEYS.items():
            if prop in state:
                local[key] = state[prop]
    if local:
        players[LOCAL_PREFERENCES] = local
    library = rows.get(CHARACTERS)
    revision = rows.get(REVISION)
    if CHARACTERS in rows or REVISION in rows:
        if not isinstance(library, dict) or library.get('version', 0) != 0:
            raise ValueError('The Electron library uses an unsupported storage version.')
        records = library['state']['characters']
        recovery = library['state'].get('unsupportedCharacters', [])
        if (type(records) is not list or type(recovery) is not list
                or (REVISION in rows and (type(revision) is not str or len(revision) > 128))):
            raise ValueError('The saved character library format is unsupported.')
        records = live_value(records)
    else:
        records, recovery = [], []
    if not rows and not local:
        return None
    if len(json_bytes([records, recovery])) > MAX_LIBRARY_BYTES:
        raise ValueError('The legacy character library exceeds the transfer size limit.')
    payload = {
        'kind': 'tavern-born-library-handoff',
        'version': 3 if local else 2 if players else 1,
        'id': None,
        'characters': records,
        'unsupportedCharacters': recovery,
    }
    if players:
        payload['playerState'] = players
    if CATALOG in rows:
        settings = rows[CATALOG]
        config = settings['state']['dataSourceConfig']
        if config is not None and config['type'] == 'local':
            projected = {'tb:legacy-local-catalog-path': config['path']}
        elif preserve_catalog_settings:
            projected = {CATALOG: live_value(settings)}
        else:
            projected = {CATALOG: {'version': settings.get('version', 1), 'state': {'dataSourceConfig': config}}}
        data = json_bytes(projected)
        if len(data) > 48 * MIB:
            raise ValueError('The saved data-source settings exceed the transfer size limit.')
        catalog = base64.b64encode(gzip.compress(data, mtime=0))
        if len(catalog) > 12 * MIB:
            raise ValueError('The saved data-source settings exceed the compressed size limit.')
        payload.update(version=4, catalog=catalog.decode('ascii'))
    return {'revision': revision, 'payload': payload}
