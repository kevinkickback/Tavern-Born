use crate::windows_paths::{current_token, wide};
use cap_std::fs::Dir;
use std::{
    io,
    os::windows::io::{AsRawHandle, RawHandle},
    path::Path,
    ptr::null_mut,
};
use windows_sys::Win32::{
    Foundation::{LocalFree, ERROR_SUCCESS, GENERIC_ALL, GENERIC_WRITE},
    Security::{
        Authorization::{
            ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW,
            ConvertStringSidToSidW, GetSecurityInfo, SetEntriesInAclW, SetSecurityInfo,
            EXPLICIT_ACCESS_W, GRANT_ACCESS, SE_FILE_OBJECT, SE_KERNEL_OBJECT, SE_OBJECT_TYPE,
            SE_REGISTRY_KEY, TRUSTEE_IS_GROUP, TRUSTEE_IS_SID, TRUSTEE_W,
        },
        EqualSid, GetAce, GetSecurityDescriptorControl, GetTokenInformation, IsWellKnownSid,
        TokenUser, WinBuiltinAdministratorsSid, WinCreatorOwnerRightsSid, WinCreatorOwnerSid,
        WinLocalSystemSid, ACCESS_ALLOWED_ACE, ACE_HEADER, ACL, DACL_SECURITY_INFORMATION,
        INHERIT_ONLY_ACE, OWNER_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID,
        SECURITY_ATTRIBUTES, SE_DACL_PROTECTED, TOKEN_USER,
    },
    Storage::FileSystem::{
        CreateDirectoryW, DELETE, FILE_ADD_FILE, FILE_ADD_SUBDIRECTORY, FILE_DELETE_CHILD,
        FILE_WRITE_ATTRIBUTES, FILE_WRITE_EA, WRITE_DAC, WRITE_OWNER,
    },
    System::{
        Registry::{HKEY, KEY_CREATE_LINK, KEY_CREATE_SUB_KEY, KEY_SET_VALUE},
        SystemServices::{ACCESS_ALLOWED_ACE_TYPE, ACCESS_DENIED_ACE_TYPE},
        Threading::{GetCurrentProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE},
    },
};

const MUTATING_ACCESS: u32 = GENERIC_ALL
    | GENERIC_WRITE
    | DELETE
    | FILE_ADD_FILE
    | FILE_ADD_SUBDIRECTORY
    | FILE_DELETE_CHILD
    | FILE_WRITE_ATTRIBUTES
    | FILE_WRITE_EA
    | WRITE_DAC
    | WRITE_OWNER;
const VOLUME_MUTATING_ACCESS: u32 = MUTATING_ACCESS & !FILE_ADD_SUBDIRECTORY;
const TRUSTED_INSTALLER: &str = "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464";

struct Descriptor(*mut std::ffi::c_void);

impl Drop for Descriptor {
    fn drop(&mut self) {
        unsafe { LocalFree(self.0) };
    }
}

fn trusted_sid(sid: PSID, owner: PSID) -> bool {
    !sid.is_null()
        && unsafe {
            EqualSid(sid, owner) != 0
                || IsWellKnownSid(sid, WinLocalSystemSid) != 0
                || IsWellKnownSid(sid, WinBuiltinAdministratorsSid) != 0
        }
}

fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}

pub(crate) fn require_private(directory: &Dir) -> io::Result<()> {
    require_access(directory, false)
}

pub(crate) fn require_user_workspace(directory: &Dir) -> io::Result<()> {
    require_access(directory, true)
}

/// The elevated publisher can check this supervisor's image and liveness
/// under alternate administrator credentials without opening its profile.
pub(crate) fn allow_publisher_to_check_supervisor() -> io::Result<()> {
    let mut admins = null_mut();
    if unsafe { ConvertStringSidToSidW(wide("S-1-5-32-544").as_ptr(), &mut admins) } == 0
        || admins.is_null()
    {
        return Err(io::Error::last_os_error());
    }
    let _admins = Descriptor(admins);
    let process = unsafe { GetCurrentProcess() };
    read_security(process, SE_KERNEL_OBJECT, |_, old_acl, _| {
        let access = EXPLICIT_ACCESS_W {
            grfAccessPermissions: PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
            grfAccessMode: GRANT_ACCESS,
            grfInheritance: 0,
            Trustee: TRUSTEE_W {
                TrusteeForm: TRUSTEE_IS_SID,
                TrusteeType: TRUSTEE_IS_GROUP,
                ptstrName: admins.cast(),
                ..Default::default()
            },
        };
        let mut acl = null_mut();
        let code = unsafe { SetEntriesInAclW(1, &access, old_acl, &mut acl) };
        if code != ERROR_SUCCESS || acl.is_null() {
            return Err(io::Error::from_raw_os_error(code as i32));
        }
        let _acl = Descriptor(acl.cast());
        let code = unsafe {
            SetSecurityInfo(
                process,
                SE_KERNEL_OBJECT,
                DACL_SECURITY_INFORMATION,
                null_mut(),
                null_mut(),
                acl,
                null_mut(),
            )
        };
        if code != ERROR_SUCCESS {
            return Err(io::Error::from_raw_os_error(code as i32));
        }
        Ok(())
    })
}

fn with_user_sid<T>(operation: impl FnOnce(PSID) -> io::Result<T>) -> io::Result<T> {
    let token = current_token()?;
    // This aligned buffer can hold TOKEN_USER and the security identifier it points to.
    let mut token_bytes = [0usize; 64];
    let mut written = 0;
    if unsafe {
        GetTokenInformation(
            token.as_raw_handle(),
            TokenUser,
            token_bytes.as_mut_ptr().cast(),
            std::mem::size_of_val(&token_bytes) as u32,
            &mut written,
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    let user = unsafe { (*token_bytes.as_ptr().cast::<TOKEN_USER>()).User.Sid };
    if user.is_null() {
        return Err(invalid());
    }
    operation(user)
}

pub(crate) fn create_user_workspace(path: &Path) -> io::Result<()> {
    with_user_sid(|user| {
        let mut sid = null_mut();
        if unsafe { ConvertSidToStringSidW(user, &mut sid) } == 0 {
            return Err(io::Error::last_os_error());
        }
        let _sid = Descriptor(sid.cast());
        if sid.is_null() {
            return Err(invalid());
        }
        let len = (0..192)
            .find(|index| unsafe { *sid.add(*index) == 0 })
            .ok_or_else(invalid)?;
        let sid = String::from_utf16(unsafe { std::slice::from_raw_parts(sid, len) })
            .map_err(|_| invalid())?;
        // Protect the snapshot from inherited grants to other local accounts.
        let sddl = wide(format!(
            "O:{sid}D:P(A;OICI;FA;;;{sid})(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)"
        ));
        let mut descriptor = null_mut();
        if unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl.as_ptr(),
                1,
                &mut descriptor,
                null_mut(),
            )
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
        let _descriptor = Descriptor(descriptor);
        if descriptor.is_null() {
            return Err(invalid());
        }
        let attrs = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor,
            bInheritHandle: 0,
        };
        if unsafe { CreateDirectoryW(wide(path).as_ptr(), &attrs) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    })
}

fn require_access(directory: &Dir, user_workspace: bool) -> io::Result<()> {
    with_user_sid(|user| check_access(directory, user, user_workspace))
}

fn check_access(directory: &Dir, user: PSID, user_workspace: bool) -> io::Result<()> {
    read_security(
        directory.as_raw_handle(),
        SE_FILE_OBJECT,
        |owner, acl, descriptor| {
            if !trusted_sid(owner, user)
                || (user_workspace && unsafe { EqualSid(owner, user) == 0 })
            {
                return Err(invalid());
            }
            if user_workspace {
                let mut flags = 0;
                let mut revision = 0;
                if unsafe { GetSecurityDescriptorControl(descriptor, &mut flags, &mut revision) }
                    == 0
                    || flags & SE_DACL_PROTECTED == 0
                {
                    return Err(invalid());
                }
            }
            let restricted = if user_workspace {
                u32::MAX
            } else {
                MUTATING_ACCESS
            };
            restrict_acl(acl, restricted, !user_workspace, |trustee, _| {
                trusted_sid(trustee, user)
                    || unsafe {
                        EqualSid(owner, user) != 0
                            && IsWellKnownSid(trustee, WinCreatorOwnerRightsSid) != 0
                    }
            })
        },
    )
}

/// Machine installation authority never depends on the signed-in account's SID.
pub(crate) struct MachineProtection(Descriptor);

impl MachineProtection {
    pub(crate) fn new() -> io::Result<Self> {
        // Windows Modules Installer owns the system drive and Program Files.
        let service = wide(TRUSTED_INSTALLER);
        let mut sid = null_mut();
        if unsafe { ConvertStringSidToSidW(service.as_ptr(), &mut sid) } == 0 || sid.is_null() {
            return Err(invalid());
        }
        Ok(Self(Descriptor(sid)))
    }

    pub(crate) fn require_file(&self, handle: RawHandle, volume_root: bool) -> io::Result<()> {
        // Windows can grant Authenticated Users the right to create unrelated
        // directories at the volume root. Every existing child is checked as well.
        let restricted = if volume_root {
            VOLUME_MUTATING_ACCESS
        } else {
            MUTATING_ACCESS
        };
        self.require(handle, SE_FILE_OBJECT, restricted)
    }

    pub(crate) fn require_registry(&self, key: HKEY) -> io::Result<()> {
        let restricted = GENERIC_ALL
            | GENERIC_WRITE
            | DELETE
            | WRITE_DAC
            | WRITE_OWNER
            | KEY_SET_VALUE
            | KEY_CREATE_LINK
            | KEY_CREATE_SUB_KEY;
        self.require(key, SE_REGISTRY_KEY, restricted)
    }

    /// A publisher creates files here and keeps some of their names for recovery.
    pub(crate) fn require_output_directory(&self, directory: &Dir) -> io::Result<()> {
        read_security(
            directory.as_raw_handle(),
            SE_FILE_OBJECT,
            |owner, acl, _| self.check(owner, acl, MUTATING_ACCESS, false),
        )
    }

    fn require(&self, handle: RawHandle, object: SE_OBJECT_TYPE, mask: u32) -> io::Result<()> {
        read_security(handle, object, |owner, acl, _| {
            self.check(owner, acl, mask, true)
        })
    }

    fn check(
        &self,
        owner: PSID,
        acl: &ACL,
        mask: u32,
        ignore_inherit_only: bool,
    ) -> io::Result<()> {
        if !trusted_sid(owner, self.0 .0) {
            return Err(invalid());
        }
        restrict_acl(acl, mask, ignore_inherit_only, |trustee, inherit_only| {
            trusted_sid(trustee, self.0 .0)
                || unsafe { IsWellKnownSid(trustee, WinCreatorOwnerRightsSid) != 0 }
                || (inherit_only && unsafe { IsWellKnownSid(trustee, WinCreatorOwnerSid) != 0 })
        })
    }
}

fn read_security(
    handle: RawHandle,
    object: SE_OBJECT_TYPE,
    inspect: impl FnOnce(PSID, &ACL, PSECURITY_DESCRIPTOR) -> io::Result<()>,
) -> io::Result<()> {
    let mut owner = null_mut();
    let mut acl = null_mut();
    let mut descriptor = null_mut();
    let result = unsafe {
        GetSecurityInfo(
            handle,
            object,
            OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
            &mut owner,
            null_mut(),
            &mut acl,
            null_mut(),
            &mut descriptor,
        )
    };
    if result != ERROR_SUCCESS {
        return Err(io::Error::from_raw_os_error(result as i32));
    }
    let _guard = Descriptor(descriptor);
    if acl.is_null() || owner.is_null() {
        return Err(invalid());
    }
    // The owner and ACL borrow the descriptor allocated by GetSecurityInfo.
    inspect(owner, unsafe { &*acl }, descriptor)
}

fn restrict_acl(
    acl: &ACL,
    restricted: u32,
    ignore_inherit_only: bool,
    trusted: impl Fn(PSID, bool) -> bool,
) -> io::Result<()> {
    for index in 0..u32::from(acl.AceCount) {
        let mut raw = null_mut();
        if unsafe { GetAce(acl, index, &mut raw) } == 0 || raw.is_null() {
            return Err(invalid());
        }
        let header = unsafe { &*raw.cast::<ACE_HEADER>() };
        let inherit_only = u32::from(header.AceFlags) & INHERIT_ONLY_ACE != 0;
        if ignore_inherit_only && inherit_only {
            continue;
        }
        match u32::from(header.AceType) {
            ACCESS_DENIED_ACE_TYPE => (),
            ACCESS_ALLOWED_ACE_TYPE => {
                let access = unsafe { &*raw.cast::<ACCESS_ALLOWED_ACE>() };
                let trustee = std::ptr::from_ref(&access.SidStart).cast_mut().cast();
                if access.Mask & restricted != 0 && !trusted(trustee, inherit_only) {
                    return Err(invalid());
                }
            }
            _ => return Err(invalid()),
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_sys::Win32::Security::{GetSecurityDescriptorDacl, GetSecurityDescriptorOwner};

    fn check(sddl: &str, mask: u32, ignore_inherit_only: bool) -> io::Result<()> {
        let mut descriptor = null_mut();
        assert_ne!(
            unsafe {
                ConvertStringSecurityDescriptorToSecurityDescriptorW(
                    wide(sddl).as_ptr(),
                    1,
                    &mut descriptor,
                    null_mut(),
                )
            },
            0
        );
        let _descriptor = Descriptor(descriptor);
        let (mut owner, mut acl) = (null_mut(), null_mut());
        let (mut present, mut defaulted) = (0, 0);
        unsafe {
            assert_ne!(
                GetSecurityDescriptorOwner(descriptor, &mut owner, &mut defaulted),
                0
            );
            assert_ne!(
                GetSecurityDescriptorDacl(descriptor, &mut present, &mut acl, &mut defaulted),
                0
            );
        }
        assert!(present != 0 && !owner.is_null() && !acl.is_null());
        MachineProtection::new()?.check(owner, unsafe { &*acl }, mask, ignore_inherit_only)
    }

    #[test]
    fn machine_file_policy_allows_stock_root_creation_and_rejects_replacement_rights() {
        let stock_root = format!("O:{TRUSTED_INSTALLER}D:(A;;FA;;;BA)(A;;LC;;;AU)");
        assert!(check(&stock_root, VOLUME_MUTATING_ACCESS, true).is_ok());
        assert!(check(&stock_root, MUTATING_ACCESS, true).is_err());
        assert!(check(
            "O:BAD:(A;;FA;;;BA)(A;;0x40;;;AU)",
            VOLUME_MUTATING_ACCESS,
            true
        )
        .is_err());
        assert!(check("O:BUD:(A;;FA;;;BA)(A;;FR;;;BU)", MUTATING_ACCESS, true).is_err());
        let inherited_writer = "O:BAD:(A;;FA;;;BA)(A;OIIO;FW;;;BU)";
        assert!(check(inherited_writer, MUTATING_ACCESS, true).is_ok());
        assert!(check(inherited_writer, MUTATING_ACCESS, false).is_err());
        let stock_program_files = format!(
            "O:BAD:(A;ID;FA;;;{TRUSTED_INSTALLER})(A;OICI;FA;;;BA)(A;OICI;FA;;;SY)(A;OICI;FRFX;;;BU)(A;OICIIO;GA;;;CO)"
        );
        assert!(check(&stock_program_files, MUTATING_ACCESS, false).is_ok());
    }
}
