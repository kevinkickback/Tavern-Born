use super::*;
use serde_json::{json, Value};
use std::{env, fs, path::PathBuf};

const TRANSFER_ID: &str = "d359a3c6-348e-47cc-bd0f-a0d904ab1189";
const DESTINATION_REVISION: &str = "afb7c8f7-95a3-457c-aa60-d7b447fe9127";
const BACKUP_FILENAME: &str = "library-backup.json";

fn sha256(bytes: &[u8]) -> String {
    hex_digest(&Sha256::digest(bytes))
}

fn transfer_fixture(profile: &Path) -> (Value, Vec<u8>, String) {
    // Escapes and number spelling must survive as the original payload bytes.
    let payload = format!(
        r#"{{"kind":"tavern-born-library-handoff","version":1,"id":"{TRANSFER_ID}","characters":[],"unsupportedCharacters":[{{"value":1e-7,"name":"商"}}]}}"#
    );
    let backup = format!(r#"{{"revision":null,"payload":{payload}}}"#).into_bytes();
    let report = json!({
        "kind": "tavern-born-windows-preparation",
        "version": 1,
        "source": {"profile": profile, "revision": null},
        "backup": {"file": BACKUP_FILENAME, "sha256": sha256(&backup)},
        "receiverSha256": "a".repeat(64),
        "destination": {
            "id": TRANSFER_ID,
            "digest": sha256(payload.as_bytes()),
            "revision": DESTINATION_REVISION
        },
    });
    (report, backup, payload)
}

#[test]
fn constructs_the_original_cold_verification_frame_without_reencoding_payload() {
    let (report, backup, payload) = transfer_fixture(Path::new(r"C:Source"));
    let report_bytes = serde_json::to_vec(&report).unwrap();
    let report = parse_report(&report_bytes).unwrap();
    assert_eq!(
        verification_request(&backup, &report).unwrap(),
        format!(
            r#"{{"revision":"{DESTINATION_REVISION}","payload":{payload},"expectedDigest":"{}"}}"#,
            sha256(payload.as_bytes())
        )
        .as_bytes()
    );
}

#[test]
fn refuses_wrong_backup_bytes_payload_or_source_revision() {
    let (report, backup, _) = transfer_fixture(Path::new(r"C:Source"));
    let mut changed = backup.clone();
    changed.push(b' ');
    let report_bytes = serde_json::to_vec(&report).unwrap();
    assert!(verification_request(&changed, &parse_report(&report_bytes).unwrap()).is_err());

    for (field, replacement) in [
        ("/source/revision", json!("different-source-revision")),
        ("/destination/digest", json!("e".repeat(64))),
        (
            "/destination/id",
            json!("fb425dad-229f-46cf-8b12-ba8607547aeb"),
        ),
    ] {
        let mut altered = report.clone();
        *altered.pointer_mut(field).unwrap() = replacement;
        let report_bytes = serde_json::to_vec(&altered).unwrap();
        assert!(verification_request(&backup, &parse_report(&report_bytes).unwrap()).is_err());
    }
}

#[test]
fn recognizes_only_the_first_or_exact_digest_named_backup() {
    let (mut report, _, _) = transfer_fixture(Path::new(r"C:Source"));
    let digest = report["destination"]["digest"].as_str().unwrap().to_owned();
    report["backup"]["file"] = json!(format!("library-backup-{digest}.json"));
    assert!(parse_report(&serde_json::to_vec(&report).unwrap()).is_ok());

    for invalid_file in [
        format!(r"..\library-backup-{digest}.json"),
        format!("library-backup-{}.json", "a".repeat(64)),
        "library-backup.json:stream".to_string(),
    ] {
        report["backup"]["file"] = json!(invalid_file);
        assert!(parse_report(&serde_json::to_vec(&report).unwrap()).is_err());
    }
}

#[test]
fn requires_the_selected_installation_scope_and_location() {
    let setup = RegisteredSetup {
        scope: Scope::CurrentUser,
        install_directory: PathBuf::from(r"C:\Games\Tavern-Born"),
        source_profile: PathBuf::from(r"C:\Source"),
    };
    let (report, _, _) = transfer_fixture(&setup.source_profile);
    let mut request = json!({
        "scope": "current-user",
        "installDirectory": setup.install_directory,
        "report": report,
    });
    assert!(bind_installation(&serde_json::to_vec(&request).unwrap(), &setup).is_ok());
    request["installDirectory"] = json!(r"C:\Other");
    assert!(bind_installation(&serde_json::to_vec(&request).unwrap(), &setup).is_err());
    request["installDirectory"] = json!(setup.install_directory);
    request["scope"] = json!("all-users");
    assert!(bind_installation(&serde_json::to_vec(&request).unwrap(), &setup).is_err());
}

struct SourceFixture(PathBuf);

impl SourceFixture {
    fn new() -> Self {
        let root = dunce::canonicalize(env::temp_dir())
            .unwrap()
            .join(format!("tb-preparation-{}", Uuid::new_v4()));
        fs::create_dir_all(root.join("tauri-migration")).unwrap();
        Self(root)
    }
}

impl Drop for SourceFixture {
    fn drop(&mut self) {
        let migration = self.0.join("tauri-migration");
        let _ = fs::remove_file(migration.join(BACKUP_FILENAME));
        let _ = fs::remove_dir(migration);
        let _ = fs::remove_dir(&self.0);
    }
}

#[test]
fn binds_backup_to_authoritative_source_and_blocks_changes_while_open() {
    let source = SourceFixture::new();
    let other = SourceFixture::new();
    let (report, bytes, _) = transfer_fixture(&source.0);
    let path = source.0.join("tauri-migration").join(BACKUP_FILENAME);
    fs::write(&path, &bytes).unwrap();
    fs::write(
        other.0.join("tauri-migration").join(BACKUP_FILENAME),
        &bytes,
    )
    .unwrap();
    let report_bytes = serde_json::to_vec(&report).unwrap();
    let report = parse_report(&report_bytes).unwrap();
    assert!(open_retained_backup(&other.0, &report).is_err());

    let (handle, saved_bytes) = open_retained_backup(&source.0, &report).unwrap();
    assert_eq!(bytes, saved_bytes);
    assert!(fs::OpenOptions::new().write(true).open(&path).is_err());
    assert!(fs::remove_file(&path).is_err());
    drop(handle);
    assert_eq!(fs::read(&path).unwrap(), bytes);
}

#[test]
fn opens_the_legacy_bridges_two_link_backup_without_reencoding_it() {
    let path = std::env::temp_dir().join(format!("tb-linked-backup-{}", Uuid::new_v4()));
    std::fs::create_dir(&path).unwrap();
    let bytes = br#"{"revision":"seed","payload":{"kind":"tavern-born-library-handoff"}}"#;
    let original = path.join("library-candidate-source.json");
    let alias = "library-backup-digest.json";
    std::fs::write(&original, bytes).unwrap();
    std::fs::hard_link(&original, path.join(alias)).unwrap();
    let directory = open_local_dir(&path).unwrap();
    let (pinned, retained) = read_backup_file(&directory, alias).unwrap();
    assert_eq!(retained, bytes);
    assert!(std::fs::OpenOptions::new()
        .write(true)
        .open(&original)
        .is_err());
    drop(pinned);
    drop(directory);
    std::fs::remove_file(path.join(alias)).unwrap();
    std::fs::remove_file(original).unwrap();
    std::fs::remove_dir(path).unwrap();
}
