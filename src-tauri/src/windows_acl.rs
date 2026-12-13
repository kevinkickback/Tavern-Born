use crate::windows_paths::{current_token, wide};
use cap_std::fs::Dir;
use std::{io, os::windows::io::AsRawHandle, path::Path, ptr::null_mut};
use windows_sys::Win32::{
    Foundation::{LocalFree, ERROR_SUCCESS, GENERIC_ALL, GENERIC_WRITE},
    Security::{
        Authorization::{
            ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW,
            GetSecurityInfo, SE_FILE_OBJECT,
        },
        EqualSid, GetAce, GetSecurityDescriptorControl, GetTokenInformation, IsWellKnownSid,
        TokenUser, WinBuiltinAdministratorsSid, WinCreatorOwnerRightsSid, WinLocalSystemSid,
        ACCESS_ALLOWED_ACE, ACE_HEADER, DACL_SECURITY_INFORMATION, INHERIT_ONLY_ACE,
        OWNER_SECURITY_INFORMATION, PSID, SECURITY_ATTRIBUTES, SE_DACL_PROTECTED, TOKEN_USER,
    },
    Storage::FileSystem::{
        CreateDirectoryW, DELETE, FILE_ADD_FILE, FILE_ADD_SUBDIRECTORY, FILE_DELETE_CHILD,
        FILE_WRITE_ATTRIBUTES, FILE_WRITE_EA, WRITE_DAC, WRITE_OWNER,
    },
    System::SystemServices::{ACCESS_ALLOWED_ACE_TYPE, ACCESS_DENIED_ACE_TYPE},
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
    let mut owner = null_mut();
    let mut acl = null_mut();
    let mut descriptor = null_mut();
    let result = unsafe {
        GetSecurityInfo(
            directory.as_raw_handle(),
            SE_FILE_OBJECT,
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
    if acl.is_null()
        || !trusted_sid(owner, user)
        || (user_workspace && unsafe { EqualSid(owner, user) == 0 })
    {
        return Err(invalid());
    }
    if user_workspace {
        let mut flags = 0;
        let mut revision = 0;
        if unsafe { GetSecurityDescriptorControl(descriptor, &mut flags, &mut revision) } == 0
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
    for index in 0..u32::from(unsafe { (*acl).AceCount }) {
        let mut raw = null_mut();
        if unsafe { GetAce(acl, index, &mut raw) } == 0 || raw.is_null() {
            return Err(invalid());
        }
        let header = unsafe { &*raw.cast::<ACE_HEADER>() };
        if !user_workspace && u32::from(header.AceFlags) & INHERIT_ONLY_ACE != 0 {
            continue;
        }
        match u32::from(header.AceType) {
            ACCESS_DENIED_ACE_TYPE => (),
            ACCESS_ALLOWED_ACE_TYPE => {
                let access = unsafe { &*raw.cast::<ACCESS_ALLOWED_ACE>() };
                let trustee = std::ptr::from_ref(&access.SidStart).cast_mut().cast();
                let owner_rights = unsafe {
                    EqualSid(owner, user) != 0
                        && IsWellKnownSid(trustee, WinCreatorOwnerRightsSid) != 0
                };
                if access.Mask & restricted != 0 && !trusted_sid(trustee, user) && !owner_rights {
                    return Err(invalid());
                }
            }
            _ => return Err(invalid()),
        }
    }
    Ok(())
}
