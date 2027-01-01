use super::*;
use crate::windows_paths::{known_folder, local_components, ShellApartment};
use std::{env, fs, process::Command, slice};
use uuid::Uuid;
use windows_sys::Win32::System::Registry::{
    RegCreateKeyExW, RegDeleteTreeW, RegSetValueExW, KEY_SET_VALUE, REG_EXPAND_SZ,
    REG_OPTION_VOLATILE, REG_SZ, REG_VALUE_TYPE,
};
use windows_sys::Win32::UI::Shell::{
    FOLDERID_RoamingAppData, KF_FLAG_DEFAULT_PATH, KF_FLAG_DONT_VERIFY,
};

struct RegistryFixture(String);

impl RegistryFixture {
    fn new() -> Self {
        Self(format!(
            r"Software\TavernBorn-Setup-Test-{}",
            Uuid::new_v4()
        ))
    }

    fn path(&self, leaf: &str) -> String {
        format!(r"{}\{leaf}", self.0)
    }

    fn set(&self, leaf: &str, name: &str, value: &str, kind: REG_VALUE_TYPE) {
        let mut key = null_mut();
        assert_eq!(
            unsafe {
                RegCreateKeyExW(
                    HKEY_CURRENT_USER,
                    wide(self.path(leaf)).as_ptr(),
                    0,
                    null(),
                    REG_OPTION_VOLATILE,
                    KEY_SET_VALUE | KEY_WOW64_64KEY,
                    null(),
                    &mut key,
                    null_mut(),
                )
            },
            ERROR_SUCCESS,
        );
        let key = RegistryKey(key);
        let wide_value = wide(value);
        let bytes = unsafe {
            slice::from_raw_parts(
                wide_value.as_ptr().cast::<u8>(),
                size_of_val(wide_value.as_slice()),
            )
        };
        assert_eq!(
            unsafe {
                RegSetValueExW(
                    key.0,
                    wide(name).as_ptr(),
                    0,
                    kind,
                    bytes.as_ptr(),
                    bytes.len() as u32,
                )
            },
            ERROR_SUCCESS
        );
    }

    fn registration(&self, scope: &Scope) -> io::Result<Option<LegacyInstallation>> {
        read_registration(
            HKEY_CURRENT_USER,
            &self.path("Product"),
            &self.path("Uninstall"),
            scope,
        )
    }

    fn read(&self, scope: &Scope) -> io::Result<Option<LegacyInstallation>> {
        let Some(installation) = self.registration(scope)? else {
            return Ok(None);
        };
        require_installed_files(&installation.directory)?;
        Ok(Some(installation))
    }
}

impl Drop for RegistryFixture {
    fn drop(&mut self) {
        // Remove only the per-test subtree generated under this user's Software key.
        unsafe {
            RegDeleteTreeW(HKEY_CURRENT_USER, wide(&self.0).as_ptr());
        }
    }
}

#[test]
fn copies_the_electron_registration_into_a_current_user_rollback_key() {
    let registry = RegistryFixture::new();
    let backup = RegistryKey::create(
        HKEY_CURRENT_USER,
        &registry.path("Rollback"),
        KEY_READ | KEY_WRITE | WRITE_DAC,
    )
    .unwrap();
    registry.set("Released", "DisplayVersion", "1.1.0", REG_SZ);
    registry.set("Released", "DisplayName", "Tavern-Born", REG_SZ);
    let source = RegistryKey::open(HKEY_CURRENT_USER, &registry.path("Released"), KEY_READ)
        .unwrap()
        .unwrap();

    registry_status(unsafe { RegCopyTreeW(source.0, null(), backup.0) }).unwrap();

    assert_eq!(backup.string("DisplayVersion").unwrap(), "1.1.0");
    assert_eq!(backup.string("DisplayName").unwrap(), "Tavern-Born");
    assert_eq!(source.string("DisplayVersion").unwrap(), "1.1.0");
}

#[test]
fn shared_registry_lookup_refuses_link_indicators_before_opening_children() {
    let registry = RegistryFixture::new();
    let path = registry.path(r"Parent\Install");
    assert!(machine_source::open_machine_key(HKEY_CURRENT_USER, &path)
        .unwrap()
        .is_none());
    registry.set(r"Parent\Install", "Version", "1.1.0", REG_SZ);
    assert_eq!(
        machine_source::open_machine_key(HKEY_CURRENT_USER, &path)
            .unwrap()
            .unwrap()
            .string("Version")
            .unwrap(),
        "1.1.0"
    );
    registry.set("Parent", "SymbolicLinkValue", "test value", REG_SZ);
    assert!(machine_source::open_machine_key(HKEY_CURRENT_USER, &path).is_err());
}

struct DirectoryFixture(PathBuf);

impl DirectoryFixture {
    fn new() -> Self {
        let path = dunce::canonicalize(env::temp_dir())
            .unwrap()
            .join(format!("Tavern Born Setup Test {}", Uuid::new_v4()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }

    fn write_program(&self) {
        for name in ["Tavern-Born.exe", UNINSTALLER] {
            fs::write(self.0.join(name), b"metadata marker").unwrap();
        }
        fs::create_dir(self.0.join("resources")).unwrap();
        fs::write(self.0.join("resources/app.asar"), b"metadata marker").unwrap();
    }
}

impl Drop for DirectoryFixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn authorizes_the_registered_new_binary_and_version_only_from_its_installed_path() {
    let registry = RegistryFixture::new();
    let install = DirectoryFixture::new();
    install.write_program();
    fs::write(install.0.join(TAURI_UNINSTALLER), b"new uninstaller").unwrap();
    for (field, value) in [
        ("MainBinaryName", TAURI_EXECUTABLE.to_owned()),
        ("DisplayVersion", "1.1.0".to_owned()),
        ("InstallLocation", format!("\"{}\"", install.0.display())),
        (
            "UninstallString",
            format!("\"{}\"", install.0.join(TAURI_UNINSTALLER).display()),
        ),
    ] {
        registry.set("Replacement", field, &value, REG_SZ);
    }
    let key = RegistryKey::read(HKEY_CURRENT_USER, &registry.path("Replacement"))
        .unwrap()
        .unwrap();
    let executable = install.0.join(TAURI_EXECUTABLE);
    assert!(verify_receiver_install(&key, &install.0, "1.1.0", &executable).is_ok());
    assert!(verify_receiver_install(&key, &install.0, "1.1.1", &executable).is_err());
    let stranger = DirectoryFixture::new();
    stranger.write_program();
    assert!(verify_receiver_install(
        &key,
        &install.0,
        "1.1.0",
        &stranger.0.join(TAURI_EXECUTABLE)
    )
    .is_err());
    fs::remove_file(install.0.join(TAURI_UNINSTALLER)).unwrap();
    assert!(verify_receiver_install(&key, &install.0, "1.1.0", &executable).is_err());
    fs::write(install.0.join(TAURI_UNINSTALLER), b"restored uninstaller").unwrap();
    assert!(verify_receiver_install(&key, &install.0, "1.1.0", &executable).is_ok());
}

#[test]
fn copies_values_and_retires_only_the_open_registry_leaf() {
    let registry = RegistryFixture::new();
    registry.set("Live", "DisplayVersion", "1.1.0", REG_SZ);
    registry.set("Backup", "Fixture", "temporary", REG_SZ);
    registry.set("Unrelated", "DisplayVersion", "untouched", REG_SZ);
    let open =
        |leaf, access| RegistryKey::open(HKEY_CURRENT_USER, &registry.path(leaf), access).unwrap();
    let live = open("Live", KEY_READ | DELETE).unwrap();
    let backup = open("Backup", KEY_READ | KEY_SET_VALUE).unwrap();
    copy_registry_leaf_values(&live, &backup).unwrap();
    assert_eq!(backup.string("DisplayVersion").unwrap(), "1.1.0");
    registry.set(r"Live\Unexpected", "Fixture", "keep", REG_SZ);
    assert!(delete_open_leaf(&live).is_err());
    assert_eq!(live.string("DisplayVersion").unwrap(), "1.1.0");
    drop(live);
    registry.set("OtherLive", "DisplayVersion", "1.0.0", REG_SZ);
    delete_open_leaf(&open("OtherLive", KEY_READ | DELETE).unwrap()).unwrap();
    assert!(open("OtherLive", KEY_READ).is_none());
    assert_eq!(
        open("Unrelated", KEY_READ)
            .unwrap()
            .string("DisplayVersion")
            .unwrap(),
        "untouched",
    );
}

#[test]
fn machine_profile_permission_is_bound_to_the_installed_image() {
    let registry = RegistryFixture::new();
    let install = DirectoryFixture::new();
    let executable = install.0.join(TAURI_EXECUTABLE);
    let uninstaller = install.0.join(TAURI_UNINSTALLER);
    fs::write(&executable, b"approved").unwrap();
    fs::write(&uninstaller, b"uninstaller").unwrap();
    let directory = install.0.to_str().unwrap();
    registry.set("Product", "", directory, REG_SZ);
    let digest =
        crate::setup_preparation::sha256_file(fs::File::open(&executable).unwrap()).unwrap();
    registry.set("Cutover", "Fixture", "temporary", REG_SZ);
    let marker = RegistryKey::open(
        HKEY_CURRENT_USER,
        &registry.path("Cutover"),
        KEY_READ | KEY_SET_VALUE,
    )
    .unwrap()
    .unwrap();
    write_machine_profile_marker(&marker, &install.0, &digest).unwrap();
    write_machine_profile_marker(&marker, &install.0, &digest).unwrap();
    assert!(write_machine_profile_marker(&marker, &install.0, "different digest").is_err());
    for (field, value) in [
        ("MainBinaryName", TAURI_EXECUTABLE.to_owned()),
        ("DisplayVersion", "1.2.0".to_owned()),
        ("InstallLocation", format!("\"{directory}\"")),
        ("UninstallString", format!("\"{}\"", uninstaller.display())),
    ] {
        registry.set("Uninstall", field, &value, REG_SZ);
    }
    let read = |key| {
        RegistryKey::read(HKEY_CURRENT_USER, &registry.path(key))
            .unwrap()
            .unwrap()
    };
    let product = read("Product");
    let uninstall = read("Uninstall");
    let verify =
        || verify_machine_profile_install(&marker, &product, &uninstall, "1.2.0", &executable);
    let image = verify().unwrap();
    assert!(fs::write(&executable, b"different").is_err());
    drop(image);
    fs::write(&executable, b"tampered").unwrap();
    assert_eq!(verify().unwrap_err().kind(), io::ErrorKind::InvalidData);
}

#[test]
fn only_a_machine_registration_for_the_running_path_reserves_its_update_route() {
    let registry = RegistryFixture::new();
    let shared = DirectoryFixture::new();
    let personal = DirectoryFixture::new();
    shared.write_program();
    personal.write_program();
    let read = |key| RegistryKey::read(HKEY_CURRENT_USER, &registry.path(key)).unwrap();
    let exe = shared.0.join(TAURI_EXECUTABLE);
    let other_exe = personal.0.join(TAURI_EXECUTABLE);
    assert!(!machine_install_owns_path(None, None, &exe).unwrap());

    // The product key alone can exist before NSIS publishes its uninstall entry.
    registry.set("Shared", "", shared.0.to_str().unwrap(), REG_SZ);
    let install = read("Shared").unwrap();
    assert!(machine_install_owns_path(Some(&install), None, &exe).unwrap());
    assert!(!machine_install_owns_path(Some(&install), None, &other_exe).unwrap());

    registry.set(
        "Uninstall",
        "InstallLocation",
        &format!("\"{}\"", shared.0.display()),
        REG_SZ,
    );
    let uninstall = read("Uninstall").unwrap();
    assert!(machine_install_owns_path(None, Some(&uninstall), &exe).unwrap());
    assert!(!machine_install_owns_path(Some(&install), Some(&uninstall), &other_exe).unwrap());
}

#[test]
fn selects_a_separate_destination_and_requires_exact_replacement_registration() {
    let sandbox = DirectoryFixture::new();
    let parent = open_local_dir(&sandbox.0).unwrap();
    let source = RegisteredSetup {
        scope: Scope::CurrentUser,
        install_directory: sandbox.0.join("Custom Electron Location"),
        source_profile: sandbox.0.join("Old Profile"),
    };
    let target = replacement_location(&source).unwrap();
    assert_ne!(target, source.install_directory);
    assert_eq!(
        check_replacement(&parent, target.clone(), None, "1.2.0").unwrap(),
        (target.clone(), false)
    );
    fs::create_dir(&target).unwrap();
    assert_eq!(
        check_replacement(&parent, target.clone(), None, "1.2.0").unwrap(),
        (target.clone(), false)
    );
    fs::write(target.join(TAURI_EXECUTABLE), b"candidate file").unwrap();
    fs::write(target.join(TAURI_UNINSTALLER), b"candidate uninstaller").unwrap();
    let registry = RegistryFixture::new();
    let read_registration =
        || RegistryKey::read(HKEY_CURRENT_USER, &registry.path("Replacement")).unwrap();
    registry.set("Replacement", "MainBinaryName", TAURI_EXECUTABLE, REG_SZ);
    assert_eq!(
        check_replacement(&parent, target.clone(), read_registration(), "1.2.0").unwrap(),
        (target.clone(), false)
    );
    registry.set("Replacement", "InstallLocation", "C:\\Independent", REG_SZ);
    assert!(check_replacement(&parent, target.clone(), read_registration(), "1.2.0").is_err());
    for (field, value) in [
        ("MainBinaryName", TAURI_EXECUTABLE.to_owned()),
        ("DisplayVersion", "1.2.0".to_owned()),
        ("InstallLocation", format!("\"{}\"", target.display())),
        (
            "UninstallString",
            format!("\"{}\"", target.join(TAURI_UNINSTALLER).display()),
        ),
    ] {
        registry.set("Replacement", field, &value, REG_SZ);
    }
    assert_eq!(
        check_replacement(&parent, target.clone(), read_registration(), "1.2.0").unwrap(),
        (target.clone(), true)
    );
    assert!(check_replacement(&parent, target, read_registration(), "1.2.1").is_err());
}

#[test]
fn reads_the_producer_pair_for_a_custom_local_install_and_rejects_partial_or_nonliteral_values() {
    let registry = RegistryFixture::new();
    let install = DirectoryFixture::new();
    install.write_program();
    let path = install.0.to_str().unwrap();
    let command = format!("\"{}\" /currentuser", install.0.join(UNINSTALLER).display());

    assert_eq!(registry.read(&Scope::CurrentUser).unwrap(), None);
    registry.set("Product", "InstallLocation", path, REG_SZ);
    assert!(registry.read(&Scope::CurrentUser).is_err());
    registry.set("Uninstall", "UninstallString", &command, REG_SZ);
    for version in ["1.0.0", "1.1.0"] {
        registry.set("Uninstall", "DisplayVersion", version, REG_SZ);
        assert_eq!(
            registry.read(&Scope::CurrentUser).unwrap(),
            Some(LegacyInstallation {
                scope: Scope::CurrentUser,
                directory: install.0.clone(),
                version: version.to_owned(),
            })
        );
    }
    registry.set("Uninstall", "DisplayVersion", "1.1.1", REG_SZ);
    assert!(registry.read(&Scope::CurrentUser).is_err());
    registry.set("Uninstall", "DisplayVersion", "1.1.0", REG_SZ);
    assert!(registry.read(&Scope::AllUsers).is_err());
    registry.set(
        "Uninstall",
        "UninstallString",
        &format!("{command} /S"),
        REG_SZ,
    );
    assert!(registry.read(&Scope::CurrentUser).is_err());
    let other_case = format!(
        "\"{}\" /currentuser",
        install.0.join(UNINSTALLER.to_ascii_lowercase()).display()
    );
    registry.set("Uninstall", "UninstallString", &other_case, REG_SZ);
    assert!(registry.read(&Scope::CurrentUser).is_err());
    registry.set("Uninstall", "UninstallString", &command, REG_SZ);
    registry.set("Product", "InstallLocation", path, REG_EXPAND_SZ);
    assert!(registry.read(&Scope::CurrentUser).is_err());
}

#[test]
fn attests_the_machine_registration_separately_from_the_installed_files() {
    let registry = RegistryFixture::new();
    let install = DirectoryFixture::new();
    let path = install.0.to_str().unwrap();
    let command = format!("\"{}\" /allusers", install.0.join(UNINSTALLER).display());
    registry.set("Product", "InstallLocation", path, REG_SZ);
    registry.set("Uninstall", "UninstallString", &command, REG_SZ);
    registry.set("Uninstall", "DisplayVersion", "1.1.0", REG_SZ);

    let proved = LegacyInstallation {
        scope: Scope::AllUsers,
        directory: install.0.clone(),
        version: "1.1.0".to_owned(),
    };
    assert!(registry.registration(&Scope::CurrentUser).is_err());
    assert!(registry.read(&Scope::AllUsers).is_err());
    assert_eq!(
        registry.registration(&Scope::AllUsers).unwrap(),
        Some(proved)
    );
    install.write_program();
    assert!(registry.read(&Scope::AllUsers).unwrap().is_some());
}

#[test]
fn conflicting_or_inaccessible_scopes_never_choose_a_profile() {
    let path = PathBuf::from(r"C:\custom install");
    let registration = |scope| LegacyInstallation {
        scope,
        directory: path.clone(),
        version: "1.1.0".to_owned(),
    };
    assert_eq!(
        resolve(
            Ok(Some(registration(Scope::CurrentUser))),
            Ok(Some(registration(Scope::AllUsers))),
            || panic!("ambiguous")
        ),
        Probe::AmbiguousRegistration
    );
    assert_eq!(
        resolve(
            Ok(Some(registration(Scope::CurrentUser))),
            Err(io::ErrorKind::PermissionDenied.into()),
            || panic!("inaccessible")
        ),
        Probe::UncertainRegistration
    );
}

#[test]
fn keeps_profile_discovery_distinct_from_install_registration() {
    let profile = PathBuf::from(r"C:\AppData\Roaming\tavern-born");
    let install = PathBuf::from(r"C:\installed game");
    let registration = |scope| LegacyInstallation {
        scope,
        directory: install.clone(),
        version: "1.1.0".to_owned(),
    };
    assert_eq!(
        resolve(Ok(None), Ok(None), || Ok((
            profile.clone(),
            ElectronProfile::Found
        ))),
        Probe::NoRegistration {
            library: ElectronProfile::Found
        }
    );
    assert_eq!(
        resolve(Ok(None), Ok(Some(registration(Scope::AllUsers))), || Ok((
            profile.clone(),
            ElectronProfile::Absent
        ))),
        Probe::Candidate {
            scope: Scope::AllUsers,
            install_directory: install.clone(),
            source_profile: profile.clone(),
            library: ElectronProfile::Absent,
        }
    );
    assert_eq!(
        resolve(Ok(Some(registration(Scope::CurrentUser))), Ok(None), || Ok(
            (profile, ElectronProfile::Uncertain)
        )),
        Probe::UncertainProfile
    );
}

#[test]
fn local_path_parser_rejects_network_device_drive_relative_and_ambiguous_segments() {
    for path in [
        r"C:\",
        r"\\host\share\Tavern-Born",
        r"\\?\C:\Tavern-Born",
        r"C:Tavern-Born",
        r"C:\parent\..\Tavern-Born",
        r"C:\parent\.\Tavern-Born",
        r"C:\parent.\Tavern-Born",
        r"C:\Tavern-Born:alias",
    ] {
        assert!(
            local_components(Path::new(path)).is_err(),
            "accepted {path}"
        );
    }
}

#[test]
fn shell_known_folder_uses_the_same_default_and_effective_paths_with_process_overrides() {
    const EXPECTED_DEFAULT: &str = "TAVERN_BORN_TEST_EXPECTED_DEFAULT_ROAMING";
    const EXPECTED_EFFECTIVE: &str = "TAVERN_BORN_TEST_EXPECTED_EFFECTIVE_ROAMING";
    let _apartment = ShellApartment::enter().unwrap();
    let token = current_token().unwrap();
    let default = known_folder(
        &token,
        &FOLDERID_RoamingAppData,
        KF_FLAG_DEFAULT_PATH | KF_FLAG_DONT_VERIFY,
    )
    .unwrap();
    let effective = known_folder(&token, &FOLDERID_RoamingAppData, KF_FLAG_DONT_VERIFY).unwrap();
    if let Some(expected) = env::var_os(EXPECTED_DEFAULT) {
        assert_eq!(default.as_os_str(), expected);
        assert_eq!(
            effective.as_os_str(),
            env::var_os(EXPECTED_EFFECTIVE).unwrap()
        );
        return;
    }
    let overrides = DirectoryFixture::new();
    let child = Command::new(env::current_exe().unwrap())
        .args(["--exact", "electron_setup::tests::shell_known_folder_uses_the_same_default_and_effective_paths_with_process_overrides"])
        .env(EXPECTED_DEFAULT, default.as_os_str())
        .env(EXPECTED_EFFECTIVE, effective.as_os_str())
        .env("APPDATA", &overrides.0)
        .env("USERPROFILE", &overrides.0)
        .output()
        .unwrap();
    assert!(
        child.status.success(),
        "{}",
        String::from_utf8_lossy(&child.stdout)
    );
}

#[test]
fn rejects_a_reparse_ancestor_even_when_the_expected_program_files_are_present() {
    let actual = DirectoryFixture::new();
    let fixture = DirectoryFixture::new();
    actual.write_program();
    let junction = fixture.0.join("false install");
    assert!(Command::new("node")
        .args([
            "-e",
            "require('node:fs').symlinkSync(process.argv[1], process.argv[2], 'junction')"
        ])
        .arg(&actual.0)
        .arg(&junction)
        .status()
        .unwrap()
        .success());
    let result = open_local_dir(&junction);
    fs::remove_dir(junction).unwrap();
    assert!(result.is_err());
}
