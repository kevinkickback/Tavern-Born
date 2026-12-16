use super::*;

struct Fixture(PathBuf);

impl Fixture {
    fn create() -> Self {
        let path =
            std::env::temp_dir().join(format!("tavern-born-catalog-test-{}", Uuid::new_v4()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }

    fn catalog(&self) -> LocalCatalog {
        LocalCatalog::new(self.0.join("grants"))
    }

    fn folder(&self) -> Root {
        let path = self.0.join("rules");
        fs::create_dir_all(&path).unwrap();
        Root::selected(path).unwrap()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn a_late_discard_does_not_revoke_a_new_selection_of_the_same_path() {
    let fixture = Fixture::create();
    let root = fixture.folder();
    let path = root.path.to_str().unwrap();
    let root_id = root.id().unwrap();
    let catalog = fixture.catalog();
    let initial = Uuid::new_v4();
    let replacement = Uuid::new_v4();
    let initial_job = Uuid::new_v4();
    catalog.lock().unwrap().pending = Some((initial, root.clone()));
    catalog
        .begin(initial_job, path, &root_id, Some(initial), 0)
        .unwrap();
    catalog.lock().unwrap().discard(initial);
    catalog.lock().unwrap().pending = Some((replacement, root.clone()));
    catalog.lock().unwrap().discard(initial);

    assert_eq!(catalog.lease(initial_job).err(), Some(CLOSED_JOB));
    assert_eq!(
        catalog.approve(path, &root_id, Some(initial)),
        Err(SELECT_AGAIN)
    );
    assert!(catalog
        .begin(Uuid::new_v4(), path, &root_id, Some(replacement), 0)
        .is_ok());
}

#[test]
fn a_saved_grant_survives_restart_but_denies_a_replacement_directory() {
    let fixture = Fixture::create();
    let root = fixture.folder();
    let path = root.path.to_str().unwrap();
    let root_id = root.id().unwrap();
    let catalog = fixture.catalog();
    let token = Uuid::new_v4();
    fs::write(root.path.join("feats.json"), b"{}").unwrap();
    catalog.lock().unwrap().pending = Some((token, root.clone()));
    catalog.approve(path, &root_id, Some(token)).unwrap();
    drop(catalog);

    let reopened = fixture.catalog();
    let job = Uuid::new_v4();
    reopened.begin(job, path, &root_id, None, 0).unwrap();
    let lease = reopened.lease(job).unwrap();
    let body = reopened.read(&lease, "feats.json", false).unwrap();
    assert_eq!(&body[HASH_LENGTH..], b"{}");
    assert_eq!(
        reopened.read(&lease, "feats.json", true).unwrap(),
        body[..HASH_LENGTH]
    );
    assert_eq!(
        reopened.read(&lease, "missing.json", false),
        Err("ENOENT: The catalog resource is missing.")
    );
    assert_eq!(
        reopened.read(&lease, "../other.json", false),
        Err("Invalid local catalog resource key.")
    );
    fs::rename(&root.path, fixture.0.join("moved")).unwrap();
    fs::create_dir(&root.path).unwrap();
    fs::write(root.path.join("feats.json"), b"{\"changed\":true}").unwrap();

    assert_eq!(reopened.read(&lease, "feats.json", true), Err(UNAVAILABLE));
    assert_eq!(
        fixture
            .catalog()
            .begin(Uuid::new_v4(), path, &root_id, None, 0),
        Err(UNAVAILABLE)
    );

    let replacement = Root::selected(root.path.clone()).unwrap();
    let replacement_id = replacement.id().unwrap();
    let selection = Uuid::new_v4();
    reopened.lock().unwrap().pending = Some((selection, replacement));
    reopened
        .approve(path, &replacement_id, Some(selection))
        .unwrap();
    assert_eq!(
        reopened.begin(Uuid::new_v4(), path, &root_id, None, 0),
        Err(UNAVAILABLE)
    );
    fs::rename(&root.path, fixture.0.join("replacement")).unwrap();
    fs::rename(fixture.0.join("moved"), &root.path).unwrap();
    reopened
        .begin(Uuid::new_v4(), path, &root_id, None, 0)
        .unwrap();
}

#[cfg(windows)]
#[test]
fn opening_a_resource_with_an_active_writer_fails_closed() {
    let fixture = Fixture::create();
    let root = fixture.folder();
    let path = root.path.to_str().unwrap();
    let root_id = root.id().unwrap();
    let catalog = fixture.catalog();
    let grant = Uuid::new_v4();
    let job = Uuid::new_v4();
    catalog.lock().unwrap().pending = Some((grant, root.clone()));
    catalog.begin(job, path, &root_id, Some(grant), 0).unwrap();
    let lease = catalog.lease(job).unwrap();
    let mut writer = File::create(root.path.join("feats.json")).unwrap();
    writer.write_all(b"{}").unwrap();
    assert!(catalog.read(&lease, "feats.json", false).is_err());
    drop(writer);
    assert!(catalog.read(&lease, "feats.json", false).is_ok());
}
